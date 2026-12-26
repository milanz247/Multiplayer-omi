package server

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/go-sql-driver/mysql"
	"omi/internal/game"
)

type status string

const (
	waiting    status = "WAITING"
	ready      status = "READY"
	inProgress status = "IN_PROGRESS"
	completed  status = "COMPLETED"
	closed     status = "CLOSED"
	expired    status = "EXPIRED"
)

type member struct {
	MemberView
	Connection  string
	ReconnectBy *time.Time
	Joined      time.Time
}

type MemberView struct {
	profile
	Seat       int  `json:"seat"`
	Team       int  `json:"team"`
	Ready      bool `json:"ready"`
	Connected  bool `json:"connected"`
	Rematch    bool `json:"rematch_accepted"`
	Substitute bool `json:"substitute,omitempty"`
	Bot        bool `json:"bot"`
}

type match struct {
	ID                             string
	Version                        int64
	State                          game.State
	TurnDeadline, RecoveryDeadline *time.Time
	Started                        time.Time
	Completed                      *time.Time
}

type room struct {
	ID, Code, Host, Mode      string
	Status                    status
	Version                   int64
	Created, Updated, Expires time.Time
	Settings                  game.Settings
	Members                   []member
	Match                     *match
}

type RoomView struct {
	ID       string        `json:"room_id"`
	Mode     string        `json:"mode"`
	Code     string        `json:"room_code,omitempty"`
	Host     string        `json:"host_player_id"`
	Status   status        `json:"status"`
	Phase    game.Phase    `json:"phase"`
	Version  int64         `json:"room_version"`
	Created  time.Time     `json:"created_at"`
	Updated  time.Time     `json:"updated_at"`
	Expires  time.Time     `json:"expires_at"`
	Settings game.Settings `json:"settings"`
	Members  []MemberView  `json:"members"`
	GameID   string        `json:"game_id,omitempty"`
}

type GameView struct {
	ID               string       `json:"game_id"`
	RoomID           string       `json:"room_id"`
	Version          int64        `json:"state_version"`
	RulesVersion     string       `json:"rules_version"`
	Started          time.Time    `json:"started_at"`
	Completed        *time.Time   `json:"completed_at,omitempty"`
	TurnDeadline     *time.Time   `json:"turn_deadline,omitempty"`
	TurnDurationMS   int64        `json:"turn_duration_ms"`
	RecoveryDeadline *time.Time   `json:"recovery_deadline,omitempty"`
	Players          []MemberView `json:"players"`
	Public           game.Public  `json:"public"`
	Private          game.Private `json:"private"`
}

func (r *room) view() RoomView {
	phase := game.WaitingForPlayers
	if len(r.Members) == 4 {
		phase = game.SelectingTeams
	}
	if r.Status == ready {
		phase = game.ReadyToStart
	}
	v := RoomView{ID: r.ID, Mode: r.mode(), Code: r.Code, Host: r.Host, Status: r.Status, Phase: phase, Version: r.Version,
		Created: r.Created, Updated: r.Updated, Expires: r.Expires, Settings: r.Settings, Members: []MemberView{}}
	if r.Match != nil {
		v.GameID = r.Match.ID
		v.Phase = r.Match.State.Phase
	}
	for _, m := range r.Members {
		mv := m.MemberView
		mv.Substitute = r.substitute(m)
		v.Members = append(v.Members, mv)
	}
	return v
}

func (m *match) view(roomID string, players []MemberView, seat int, turnDuration time.Duration) GameView {
	return GameView{ID: m.ID, RoomID: roomID, Version: m.Version, RulesVersion: game.RulesVersion, Started: m.Started, Completed: m.Completed,
		TurnDeadline: m.TurnDeadline, TurnDurationMS: turnDuration.Milliseconds(), RecoveryDeadline: m.RecoveryDeadline, Players: players, Public: m.State.Public(), Private: m.State.Private(seat)}
}

func (r *room) index(id string) int {
	for i, m := range r.Members {
		if m.ID == id {
			return i
		}
	}
	return -1
}

func (r *room) due() *time.Time {
	switch r.Status {
	case waiting, ready, completed:
		return &r.Expires
	case inProgress:
		due := earliest(r.Match.TurnDeadline, r.Match.RecoveryDeadline)
		for _, m := range r.Members {
			due = earliest(due, m.ReconnectBy)
		}
		return due
	default:
		return nil
	}
}

func earliest(a, b *time.Time) *time.Time {
	if a == nil || (b != nil && b.Before(*a)) {
		return b
	}
	return a
}

type queryer interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}

func loadRoom(ctx context.Context, q queryer, id string, lock bool) (*room, error) {
	var r room
	var settings []byte
	var gameID sql.NullString
	query := `SELECT r.id,r.room_code,r.host_player_id,r.status,r.settings_json,r.version,r.game_id,r.created_at,r.updated_at,r.expires_at,COALESCE((SELECT room_mode FROM room_modes WHERE room_id=r.id),'classic')
  FROM rooms r WHERE r.id=?`
	if lock {
		query += " FOR UPDATE"
	}
	err := q.QueryRowContext(ctx, query, id).Scan(&r.ID, &r.Code, &r.Host, &r.Status, &settings, &r.Version, &gameID, &r.Created, &r.Updated, &r.Expires, &r.Mode)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, missing
	}
	if err != nil {
		return nil, err
	}
	if err = json.Unmarshal(settings, &r.Settings); err != nil {
		return nil, err
	}
	rows, err := q.QueryContext(ctx, `SELECT p.id,p.display_name,m.seat_number,m.team_number,m.is_ready,m.connection_id,m.reconnect_by,m.rematch,m.joined_at,b.player_id IS NOT NULL,COALESCE(a.avatar_id,'auto')
  FROM room_members m JOIN players p ON p.id=m.player_id LEFT JOIN bot_players b ON b.player_id=p.id LEFT JOIN player_avatars a ON a.player_id=p.id WHERE m.room_id=? ORDER BY m.seat_number`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var m member
		var conn sql.NullString
		if err = rows.Scan(&m.ID, &m.Name, &m.Seat, &m.Team, &m.Ready, &conn, &m.ReconnectBy, &m.Rematch, &m.Joined, &m.Bot, &m.Avatar); err != nil {
			return nil, err
		}
		m.Connection, m.Connected = conn.String, conn.Valid || m.Bot && m.ReconnectBy == nil
		r.Members = append(r.Members, m)
	}
	if err = rows.Err(); err != nil {
		return nil, err
	}
	if gameID.Valid {
		r.Match, _, err = loadMatch(ctx, q, gameID.String)
	}
	return &r, err
}

func loadMatch(ctx context.Context, q queryer, id string) (*match, string, error) {
	var m match
	var roomID string
	var state []byte
	err := q.QueryRowContext(ctx, `SELECT g.id,g.room_id,g.state_version,g.started_at,g.completed_at,s.state_json,s.turn_deadline,s.recovery_deadline
  FROM games g JOIN game_snapshots s ON s.game_id=g.id WHERE g.id=?`, id).
		Scan(&m.ID, &roomID, &m.Version, &m.Started, &m.Completed, &state, &m.TurnDeadline, &m.RecoveryDeadline)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, "", missing
	}
	if err != nil {
		return nil, "", err
	}
	err = json.Unmarshal(state, &m.State)
	return &m, roomID, err
}

func saveRoom(ctx context.Context, tx *sql.Tx, r *room, create bool) error {
	settings, err := json.Marshal(r.Settings)
	if err != nil {
		return err
	}
	var gameID any
	if r.Match != nil {
		gameID = r.Match.ID
	}
	if create {
		_, err = tx.ExecContext(ctx, `INSERT INTO rooms
   (id,room_code,host_player_id,status,settings_json,version,game_id,next_due,created_at,updated_at,expires_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
			r.ID, r.Code, r.Host, r.Status, settings, r.Version, gameID, r.due(), r.Created, r.Updated, r.Expires)
	} else {
		_, err = tx.ExecContext(ctx, `UPDATE rooms SET host_player_id=?,status=?,settings_json=?,version=?,game_id=?,next_due=?,updated_at=?,expires_at=? WHERE id=?`,
			r.Host, r.Status, settings, r.Version, gameID, r.due(), r.Updated, r.Expires, r.ID)
	}
	return err
}

// The caller holds the room row lock. Release the exact seats being vacated
// before installing their replacements, since MySQL checks the seat index on
// each statement and can't defer uniqueness until the end of a swap.
func saveMembers(ctx context.Context, tx *sql.Tx, r *room, before []member) error {
	previous := make(map[string]member, len(before))
	next := make(map[string]member, len(r.Members))
	for _, m := range r.Members {
		next[m.ID] = m
	}
	for _, old := range before {
		previous[old.ID] = old
		if m, exists := next[old.ID]; exists && m.Seat == old.Seat {
			continue
		}
		if _, err := tx.ExecContext(ctx, "DELETE FROM room_members WHERE room_id=? AND player_id=?", r.ID, old.ID); err != nil {
			return databaseStep("room_members.delete", err)
		}
	}
	for _, m := range r.Members {
		var conn any
		if m.Connected && !m.Bot {
			conn = m.Connection
		}
		old, exists := previous[m.ID]
		if exists && old.Seat == m.Seat {
			if old.Ready == m.Ready && old.Connection == m.Connection && old.Connected == m.Connected &&
				old.Rematch == m.Rematch && sameDeadline(old.ReconnectBy, m.ReconnectBy) {
				continue
			}
			if _, err := tx.ExecContext(ctx, `UPDATE room_members SET is_ready=?,connection_id=?,reconnect_by=?,rematch=?
  WHERE room_id=? AND player_id=?`, m.Ready, conn, m.ReconnectBy, m.Rematch, r.ID, m.ID); err != nil {
				return databaseStep("room_members.update", err)
			}
			continue
		}

		if _, err := tx.ExecContext(ctx, `INSERT INTO room_members
   (room_id,player_id,seat_number,is_ready,connection_id,reconnect_by,rematch,joined_at) VALUES (?,?,?,?,?,?,?,?)`,
			r.ID, m.ID, m.Seat, m.Ready, conn, m.ReconnectBy, m.Rematch, m.Joined); err != nil {
			if !exists && duplicate(err) {
				return conflict("already_in_room")
			}
			return databaseStep("room_members.insert", err)
		}
	}
	return nil
}

func sameDeadline(a, b *time.Time) bool {
	if a == nil || b == nil {
		return a == b
	}
	return a.Equal(*b)
}

func duplicate(err error) bool {
	var dbErr *mysql.MySQLError
	return errors.As(err, &dbErr) && dbErr.Number == 1062
}

type event struct {
	Protocol    int       `json:"protocol_version"`
	Type        string    `json:"type"`
	ID          string    `json:"event_id"`
	At          time.Time `json:"server_time"`
	Request     string    `json:"request_id,omitempty"`
	Room        string    `json:"room_id,omitempty"`
	Game        string    `json:"game_id,omitempty"`
	Version     int64     `json:"state_version,omitempty"`
	RoomVersion int64     `json:"room_version,omitempty"`
	Payload     any       `json:"payload"`
}

func newEvent(kind string, payload any) event {
	return event{Protocol: 1, Type: kind, ID: uuid(), At: time.Now().UTC(), Payload: payload}
}

func (r *room) wrap(e game.Event) event {
	out := newEvent(e.Type, e.Payload)
	out.Room, out.RoomVersion = r.ID, r.Version
	if r.Match != nil {
		out.Game, out.Version = r.Match.ID, r.Match.Version
	}
	return out
}

func saveMatch(ctx context.Context, tx *sql.Tx, r *room, created bool, events []event) error {
	m := r.Match
	if created {
		if _, err := tx.ExecContext(ctx, `INSERT INTO games
   (id,room_id,status,rules_version,state_version,winning_team,started_at,completed_at) VALUES (?,?,?,?,?,?,?,?)`,
			m.ID, r.ID, m.State.Phase, game.RulesVersion, m.Version, m.State.Winner, m.Started, m.Completed); err != nil {
			return err
		}
		for _, p := range r.Members {
			if _, err := tx.ExecContext(ctx, "INSERT INTO game_players (game_id,player_id,display_name,seat_number) VALUES (?,?,?,?)",
				m.ID, p.ID, p.Name, p.Seat); err != nil {
				return err
			}
		}
	} else {
		if _, err := tx.ExecContext(ctx, "UPDATE games SET status=?,state_version=?,winning_team=?,completed_at=? WHERE id=?",
			m.State.Phase, m.Version, m.State.Winner, m.Completed, m.ID); err != nil {
			return err
		}
	}
	state, err := json.Marshal(m.State)
	if err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `INSERT INTO game_snapshots
  (game_id,state_version,state_json,turn_deadline,recovery_deadline,updated_at) VALUES (?,?,?,?,?,?) AS incoming
  ON DUPLICATE KEY UPDATE state_version=incoming.state_version,state_json=incoming.state_json,
  turn_deadline=incoming.turn_deadline,recovery_deadline=incoming.recovery_deadline,updated_at=incoming.updated_at`,
		m.ID, m.Version, state, m.TurnDeadline, m.RecoveryDeadline, r.Updated); err != nil {
		return err
	}
	// Insert the ordered ledger in one round trip within the snapshot transaction.
	if len(events) == 0 {
		return nil
	}
	args := make([]any, 0, 7*len(events))
	for i, e := range events {
		payload, err := json.Marshal(e.Payload)
		if err != nil {
			return err
		}
		args = append(args, e.ID, m.ID, m.Version, i, e.Type, payload, e.At)
	}
	const row = "(?,?,?,?,?,?,?)"
	_, err = tx.ExecContext(ctx, "INSERT INTO game_events (id,game_id,state_version,event_order,event_type,event_payload,created_at) VALUES "+row+strings.Repeat(","+row, len(events)-1), args...)
	return err
}

func matchPlayers(ctx context.Context, q queryer, id string, live bool, roomID string) ([]MemberView, error) {
	rows, err := q.QueryContext(ctx, `SELECT gp.player_id,gp.display_name,gp.seat_number,gp.team_number,
  COALESCE(m.is_ready,0),m.player_id IS NOT NULL AND (m.connection_id IS NOT NULL OR (b.player_id IS NOT NULL AND m.reconnect_by IS NULL)),COALESCE(m.rematch,0),b.player_id IS NOT NULL,COALESCE(a.avatar_id,'auto'),m.player_id IS NOT NULL AND m.connection_id IS NULL AND m.reconnect_by IS NULL AND b.player_id IS NULL
  FROM game_players gp LEFT JOIN room_members m ON m.player_id=gp.player_id AND m.room_id=? AND ?
  LEFT JOIN bot_players b ON b.player_id=gp.player_id LEFT JOIN player_avatars a ON a.player_id=gp.player_id
  WHERE gp.game_id=? ORDER BY gp.seat_number`, roomID, live, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []MemberView{}
	for rows.Next() {
		var p MemberView
		if err = rows.Scan(&p.ID, &p.Name, &p.Seat, &p.Team, &p.Ready, &p.Connected, &p.Rematch, &p.Bot, &p.Avatar, &p.Substitute); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}
