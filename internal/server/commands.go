package server

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"time"

	"omi/internal/game"
)

type command struct {
	// Server-only routing hint. Excluded from the idempotency fingerprint.
	knownRoom string
	Kind      string         `json:"type"`
	Mode      string         `json:"mode,omitempty"`
	Room      string         `json:"room_id,omitempty"`
	Game      string         `json:"game_id,omitempty"`
	Version   int64          `json:"state_version,omitempty"`
	Code      string         `json:"room_code,omitempty"`
	Ready     *bool          `json:"ready,omitempty"`
	Settings  *game.Settings `json:"settings,omitempty"`
	Seats     []string       `json:"seats,omitempty"`
	Player    string         `json:"player_id,omitempty"`
	Suit      string         `json:"suit,omitempty"`
	Card      game.Card      `json:"card_id,omitempty"`
}

type receipt struct {
	Room        string `json:"room_id"`
	Game        string `json:"game_id,omitempty"`
	Version     int64  `json:"state_version,omitempty"`
	RoomVersion int64  `json:"room_version"`
	Duplicate   bool   `json:"duplicate"`
}

func (s *Server) begin(ctx context.Context) (*sql.Tx, error) {
	return s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
}

func (s *Server) currentID(ctx context.Context, player string) (string, error) {
	var id string
	err := s.db.QueryRowContext(ctx, "SELECT room_id FROM room_members WHERE player_id=?", player).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return "", missing
	}
	return id, databaseStep("room_members.find_current", err)
}

func (s *Server) commandRoom(ctx context.Context, c command) (string, error) {
	var id, step string
	var err error
	switch {
	case c.Kind == "room.join":
		step = "rooms.find_by_code"
		if !codePattern.MatchString(c.Code) {
			return "", invalid("invalid_room_code")
		}
		err = s.db.QueryRowContext(ctx, "SELECT id FROM rooms WHERE active_code=?", c.Code).Scan(&id)
	case c.Game != "" && c.knownRoom != "":
		// apply still verifies membership and match ID under the room lock.
		return c.knownRoom, nil
	case c.Game != "":
		step = "games.find_room"
		err = s.db.QueryRowContext(ctx, "SELECT room_id FROM games WHERE id=?", c.Game).Scan(&id)
	default:
		if !idPattern.MatchString(c.Room) {
			return "", invalid("invalid_room_id")
		}
		return c.Room, nil
	}
	if errors.Is(err, sql.ErrNoRows) {
		return "", missing
	}
	return id, databaseStep(step, err)
}

func previous(ctx context.Context, q queryer, player, request string, fingerprint []byte) (receipt, bool, error) {
	if request == "" {
		return receipt{}, false, nil
	}
	var old, data []byte
	err := q.QueryRowContext(ctx, "SELECT fingerprint,result_json FROM action_receipts WHERE player_id=? AND request_id=?", player, request).Scan(&old, &data)
	if errors.Is(err, sql.ErrNoRows) {
		return receipt{}, false, nil
	}
	if err != nil {
		return receipt{}, false, databaseStep("action_receipts.lookup", err)
	}
	if !bytes.Equal(old, fingerprint) {
		return receipt{}, false, conflict("request_id_reused")
	}
	var result receipt
	err = json.Unmarshal(data, &result)
	result.Duplicate = true
	return result, true, err
}

func saveReceipt(ctx context.Context, tx *sql.Tx, player, request string, fingerprint []byte, result receipt, now time.Time) error {
	if request == "" {
		return nil
	}
	data, err := json.Marshal(result)
	if err != nil {
		return err
	}
	var gid any
	if result.Game != "" {
		gid = result.Game
	}
	_, err = tx.ExecContext(ctx, "INSERT INTO action_receipts VALUES (?,?,?,?,?,?,?)", player, request, result.Room, gid, fingerprint, data, now)
	return err
}

func (s *Server) execute(ctx context.Context, i identity, c command, request, connection string) (receipt, error) {
	// Player stripes serialize attach/detach against joining and deduplicate
	// concurrent commands even when a client reuses a key across different rooms.
	unlock := s.playerLocks.lock(i.Player)
	defer unlock()
	if connection != "" && s.hub.connection(i.Player) != connection {
		return receipt{}, unauthorized
	}
	serialized, err := json.Marshal(c)
	if err != nil {
		return receipt{}, err
	}
	fingerprint := digest(string(serialized))
	if result, found, err := previous(ctx, s.db, i.Player, request, fingerprint); found || err != nil {
		return result, err
	}
	if c.Kind == "room.create" {
		return s.createRoom(ctx, i.Player, c.Settings, c.Mode, request, fingerprint)
	}
	id, err := s.commandRoom(ctx, c)
	if err != nil {
		return receipt{}, err
	}
	if c.Kind == "room.join" {
		p, err := s.player(ctx, i.Player)
		if err != nil {
			return receipt{}, databaseStep("players.load_joiner", err)
		}
		return s.change(ctx, id, c.Kind, i.Player, request, fingerprint, func(r *room, now time.Time) ([]game.Event, error) {
			return s.join(r, p, now)
		})
	}
	return s.change(ctx, id, c.Kind, i.Player, request, fingerprint, func(r *room, now time.Time) ([]game.Event, error) {
		return s.apply(r, i.Player, c, now)
	})
}

func (s *Server) createRoom(ctx context.Context, player string, settings *game.Settings, mode, request string, fingerprint []byte) (receipt, error) {
	if mode != "" && mode != classicMode && mode != duoMode {
		return receipt{}, invalid("invalid_room_mode")
	}
	rules, err := s.settings(settings)
	if err != nil {
		return receipt{}, err
	}
	if _, err = s.currentID(ctx, player); err == nil {
		return receipt{}, conflict("already_in_room")
	}
	if err != nil && !errors.Is(err, missing) {
		return receipt{}, err
	}
	p, err := s.player(ctx, player)
	if err != nil {
		return receipt{}, err
	}
	now := time.Now().UTC()
	r := &room{ID: uuid(), Host: player, Mode: mode, Status: waiting, Version: 1, Created: now, Updated: now, Expires: now.Add(s.cfg.RoomTTL), Settings: rules}
	if mode == duoMode {
		addDuoBots(r, now)
	}
	if err = s.addMember(r, p, now); err != nil {
		return receipt{}, err
	}
	result := receipt{Room: r.ID, RoomVersion: 1}
	unlock := s.roomLocks.lock(r.ID)
	defer unlock()
	for range 16 {
		n, err := game.Secure(1000000)
		if err != nil {
			return receipt{}, err
		}
		r.Code = fmt.Sprintf("%06d", n)
		err = s.insertRoom(ctx, r, player, request, fingerprint, result)
		if errors.Is(err, roomCodeCollision) {
			continue
		}
		if err != nil {
			return receipt{}, err
		}
		s.publish(r, []event{r.wrap(game.Event{Type: "room.created", Payload: r.view()})}, nil)
		return result, nil
	}
	return receipt{}, unavailable
}

var roomCodeCollision = errors.New("room code collision")

func (s *Server) insertRoom(ctx context.Context, r *room, player, request string, fingerprint []byte, result receipt) error {
	return s.roomTransaction(ctx, "room.create", func(tx *sql.Tx) error {
		if err := saveRoom(ctx, tx, r, true); err != nil {
			if duplicate(err) {
				return roomCodeCollision
			}
			return databaseStep("rooms.insert", err)
		}
		if err := persistDuoBots(ctx, tx, r); err != nil {
			return err
		}
		if err := saveMembers(ctx, tx, r, nil); err != nil {
			return err
		}
		return databaseStep("action_receipts.insert", saveReceipt(ctx, tx, player, request, fingerprint, result, r.Created))
	})
}

type roomChange struct {
	result     receipt
	room       *room
	oldMembers []member
	events     []event
}

func (s *Server) change(ctx context.Context, id, operation, player, request string, fingerprint []byte,
	apply func(*room, time.Time) ([]game.Event, error)) (receipt, error) {
	unlock := s.roomLocks.lock(id)
	defer unlock()
	var change roomChange
	err := s.roomTransaction(ctx, operation, func(tx *sql.Tx) error {
		var err error
		change, err = s.persistChange(ctx, tx, id, player, request, fingerprint, apply)
		return err
	})
	if err != nil {
		return receipt{}, err
	}
	if len(change.events) > 0 {
		s.publish(change.room, change.events, change.oldMembers)
	}
	return change.result, nil
}

func (s *Server) persistChange(ctx context.Context, tx *sql.Tx, id, player, request string, fingerprint []byte,
	apply func(*room, time.Time) ([]game.Event, error)) (roomChange, error) {
	r, err := loadRoom(ctx, tx, id, true)
	if err != nil {
		return roomChange{}, databaseStep("rooms.load_for_update", err)
	}
	oldMembers := slices.Clone(r.Members)
	var oldGame string
	if r.Match != nil {
		oldGame = r.Match.ID
	}
	now := time.Now().UTC()
	events, err := apply(r, now)
	if err != nil {
		return roomChange{}, err
	}
	result := receipt{Room: r.ID, RoomVersion: r.Version}
	if r.Match != nil {
		result.Game, result.Version = r.Match.ID, r.Match.Version
	}
	var outgoing []event
	if len(events) > 0 {
		r.Version++
		r.Updated = now
		result.RoomVersion = r.Version
		if r.Match != nil && (oldGame != r.Match.ID || r.Match.Completed == nil || r.Match.Completed.Equal(now)) {
			r.Match.Version++
			result.Version = r.Match.Version
			outgoing = wrapEvents(r, events)
			if err = saveMatch(ctx, tx, r, oldGame != r.Match.ID, outgoing); err != nil {
				return roomChange{}, databaseStep("match.save", err)
			}
		} else {
			outgoing = wrapEvents(r, events)
		}
		if err = saveRoom(ctx, tx, r, false); err != nil {
			return roomChange{}, databaseStep("rooms.update", err)
		}
		// A voluntary departure releases membership and private hand access atomically.
		if r.Status == inProgress {
			for _, m := range r.Members {
				if !m.Bot || slices.ContainsFunc(oldMembers, func(old member) bool { return old.ID == m.ID }) {
					continue
				}
				if err = registerBot(ctx, tx, m); err != nil {
					return roomChange{}, err
				}
				if _, err = tx.ExecContext(ctx, "UPDATE game_players SET player_id=?,display_name=? WHERE game_id=? AND seat_number=?", m.ID, m.Name, r.Match.ID, m.Seat); err != nil {
					return roomChange{}, err
				}
			}
		}
		if err = saveMembers(ctx, tx, r, oldMembers); err != nil {
			return roomChange{}, err
		}
	}
	if err = saveReceipt(ctx, tx, player, request, fingerprint, result, now); err != nil {
		return roomChange{}, databaseStep("action_receipts.insert", err)
	}
	return roomChange{result, r, oldMembers, outgoing}, nil
}

func wrapEvents(r *room, events []game.Event) []event {
	out := make([]event, 0, len(events))
	for _, e := range events {
		out = append(out, r.wrap(e))
	}
	return out
}

func (s *Server) settings(input *game.Settings) (game.Settings, error) {
	out := game.Settings{Target: s.cfg.Target, TieBonus: "accumulate"}
	if input != nil {
		if input.Target != 0 {
			out.Target = input.Target
		}
		if input.TieBonus != "" {
			out.TieBonus = input.TieBonus
		}
	}
	if !out.Valid() {
		return out, invalid("invalid_settings")
	}
	return out, nil
}

func (s *Server) addMember(r *room, p profile, now time.Time) error {
	seats := []int{0, 1, 2, 3}
	for _, m := range r.Members {
		seats = slices.DeleteFunc(seats, func(seat int) bool { return seat == m.Seat })
	}
	if len(seats) == 0 || (r.mode() == duoMode && r.humanCount() >= 2) {
		return conflict("room_full")
	}
	n, err := game.Secure(len(seats))
	if err != nil {
		return err
	}
	seat := seats[n]
	if r.mode() == duoMode && r.humanCount() == 0 {
		seat = seats[0]
	}
	conn := s.hub.connection(p.ID)
	r.Members = append(r.Members, member{MemberView: MemberView{profile: p, Seat: seat, Team: seat % 2, Connected: conn != ""}, Connection: conn, Joined: now})
	return nil
}

func readyStatus(r *room) {
	if r.Status != waiting && r.Status != ready {
		return
	}
	r.Status = waiting
	if len(r.Members) != 4 {
		return
	}
	for _, m := range r.Members {
		if m.Bot {
			continue
		}
		if !m.Connected || !m.Ready {
			return
		}
	}
	r.Status = ready
}

func one(kind string, payload any) []game.Event {
	return []game.Event{{Type: kind, Payload: payload}}
}

func (s *Server) apply(r *room, player string, c command, now time.Time) ([]game.Event, error) {
	index := r.index(player)
	if r.Status == closed || r.Status == expired || (r.Status != inProgress && !now.Before(r.Expires)) {
		return nil, missing
	}
	if index < 0 || r.Members[index].Bot {
		return nil, forbidden
	}
	if c.Game != "" && (r.Match == nil || c.Game != r.Match.ID) {
		return nil, conflict("inactive_game")
	}
	if r.Status == inProgress && r.due() != nil && !now.Before(*r.due()) && c.Kind != "game.leave" {
		return nil, conflict("deadline_elapsed")
	}
	switch c.Kind {
	case "room.leave", "game.leave":
		if r.Status == inProgress {
			if c.Kind != "game.leave" {
				return nil, conflict("match_in_progress")
			}
			if r.humanCount() > 1 {
				old := r.Members[index]
				events := s.remove(r, index, now)
				until := now.Add(voluntaryDelay)
				bot := member{MemberView: MemberView{profile: profile{ID: uuid(), Name: "Bot " + strconv.Itoa(old.Seat+1)}, Seat: old.Seat, Team: old.Team, Bot: true, Ready: true}, Joined: now, ReconnectBy: &until}
				r.Members = slices.Insert(r.Members, index, bot)
				events = append(events, one("room.player.joined", bot.MemberView)...)
				if r.Match.State.Turn == bot.Seat && r.Match.State.Phase == game.Paused {
					r.Match.RecoveryDeadline = &until
				}
				return append(events, s.pauseIfRequired(r, now)...), nil
			}
			events := s.abandon(r, now, "player_left")
			return append(events, s.remove(r, index, now)...), nil
		}
		return s.remove(r, index, now), nil
	case "room.ready":
		if r.Status != waiting && r.Status != ready {
			return nil, conflict("wrong_room_status")
		}
		if c.Ready == nil {
			return nil, invalid("ready_required")
		}
		if *c.Ready && !r.Members[index].Connected {
			return nil, conflict("connection_required")
		}
		if r.Members[index].Ready == *c.Ready {
			return nil, nil
		}
		r.Members[index].Ready = *c.Ready
		readyStatus(r)
		r.Expires = now.Add(s.cfg.RoomTTL)
		return one("room.player.ready", r.Members[index].MemberView), nil
	case "game.reconnect":
		if r.Status != inProgress || r.Match.State.Phase != game.Paused || r.Match.State.Turn != r.Members[index].Seat ||
			!r.Members[index].Connected {
			return nil, nil
		}
		if err := r.Match.State.Resume(); err != nil {
			return nil, err
		}
		deadline := now.Add(s.cfg.Turn)
		r.Match.TurnDeadline, r.Match.RecoveryDeadline = &deadline, nil
		return one("game.resumed", map[string]any{"turn_deadline": deadline}), nil
	case "game.trump.select", "game.card.play":
		return s.play(r, index, c, now)
	case "game.rematch.request", "game.rematch.accept", "game.rematch":
		return s.rematch(r, index, now)
	default:
		return s.hostAction(r, player, c, now)
	}
}

func (s *Server) join(r *room, p profile, now time.Time) ([]game.Event, error) {
	if r.Status == closed || r.Status == expired || (r.Status != inProgress && !now.Before(r.Expires)) {
		return nil, missing
	}
	if r.index(p.ID) >= 0 {
		return nil, nil
	}
	if len(r.Members) == 4 {
		return nil, conflict("room_full")
	}
	if r.Status != waiting && r.Status != ready {
		return nil, conflict("room_not_joinable")
	}
	if err := s.addMember(r, p, now); err != nil {
		return nil, err
	}
	r.Expires = now.Add(s.cfg.RoomTTL)
	return one("room.player.joined", r.Members[r.index(p.ID)].MemberView), nil
}

func (s *Server) remove(r *room, index int, now time.Time) []game.Event {
	removed := r.Members[index]
	r.Members = slices.Delete(r.Members, index, index+1)
	events := one("room.player.left", removed.MemberView)
	if r.humanCount() == 0 {
		r.Status = closed
		r.Members = nil
	} else if r.Host == removed.ID {
		next := slices.MinFunc(r.Members, func(a, b member) int {
			if a.Bot != b.Bot {
				if a.Bot {
					return 1
				}
				return -1
			}
			if a.Connected != b.Connected {
				if a.Connected {
					return -1
				}
				return 1
			}
			if order := a.Joined.Compare(b.Joined); order != 0 {
				return order
			}
			return a.Seat - b.Seat
		})
		r.Host = next.ID
		events = append(events, game.Event{Type: "room.host.changed", Payload: map[string]string{"host_player_id": r.Host}})
	}
	for i := range r.Members {
		r.Members[i].Rematch = false
	}
	readyStatus(r)
	r.Expires = now.Add(s.cfg.RoomTTL)
	return events
}

func (s *Server) hostAction(r *room, player string, c command, now time.Time) ([]game.Event, error) {
	if r.Host != player {
		return nil, forbidden
	}
	if r.Status == inProgress {
		return nil, conflict("match_in_progress")
	}
	switch c.Kind {
	case "room.start":
		if r.Status != ready {
			return nil, conflict("room_not_ready")
		}
		for _, m := range r.Members {
			if !m.Bot && (s.hub.connection(m.ID) != m.Connection || m.Connection == "") {
				return nil, conflict("room_not_ready")
			}
		}
		return s.start(r, now)
	case "room.close":
		r.Status = closed
		r.Members = nil
		return one("room.updated", map[string]any{"status": closed}), nil
	case "room.settings":
		rules, err := s.settings(c.Settings)
		if err != nil {
			return nil, err
		}
		r.Settings = rules
	case "room.kick":
		index := r.index(c.Player)
		if index < 0 || player == c.Player || r.Members[index].Bot {
			return nil, invalid("invalid_kick_target")
		}
		return s.remove(r, index, now), nil
	case "room.team.assign", "room.team.shuffle":
		if len(r.Members) != 4 {
			return nil, conflict("four_players_required")
		}
		seats := slices.Clone(c.Seats)
		if c.Kind == "room.team.shuffle" {
			seats = nil
			for _, m := range r.Members {
				seats = append(seats, m.ID)
			}
			if err := game.Shuffle(seats, game.Secure); err != nil {
				return nil, err
			}
		}
		seen := make(map[string]bool, 4)
		if len(seats) != 4 {
			return nil, invalid("invalid_seats")
		}
		for seat, id := range seats {
			index := r.index(id)
			if index < 0 || seen[id] {
				return nil, invalid("invalid_seats")
			}
			seen[id] = true
			r.Members[index].Seat, r.Members[index].Team = seat, seat%2
		}
	default:
		return nil, invalid("unknown_action")
	}
	for i := range r.Members {
		r.Members[i].Ready = r.Members[i].Bot
		r.Members[i].Rematch = false
	}
	readyStatus(r)
	r.Expires = now.Add(s.cfg.RoomTTL)
	if c.Kind == "room.settings" {
		return one("room.updated", map[string]any{"settings": r.Settings}), nil
	}
	return one("team.updated", r.view().Members), nil
}

func (s *Server) start(r *room, now time.Time) ([]game.Event, error) {
	state, events, err := game.Start(r.Settings, game.Secure)
	if err != nil {
		return nil, err
	}
	r.Match = &match{ID: uuid(), State: state, Started: now}
	r.Status = inProgress
	s.scheduleTurn(r, now, events)
	for i := range r.Members {
		r.Members[i].Rematch = false
		r.Members[i].Ready = r.Members[i].Bot
		r.Members[i].ReconnectBy = nil
	}
	return events, nil
}

func (s *Server) rematch(r *room, index int, now time.Time) ([]game.Event, error) {
	if r.Status != completed || r.Match.State.Phase != game.MatchCompleted || len(r.Members) != 4 {
		return nil, conflict("rematch_unavailable")
	}
	if !r.Members[index].Connected {
		return nil, conflict("connection_required")
	}
	if r.Members[index].Rematch {
		return nil, nil
	}
	for _, m := range r.Members {
		if !m.Bot && (!m.Connected || s.hub.connection(m.ID) != m.Connection) {
			return nil, conflict("connection_required")
		}
	}
	r.Members[index].Rematch = true
	events := one("game.rematch.updated", r.view().Members)
	r.Expires = now.Add(s.cfg.RoomTTL)
	for _, m := range r.Members {
		if !m.Bot && !m.Rematch {
			return events, nil
		}
	}
	started, err := s.start(r, now)
	return append(events, started...), err
}

func (s *Server) play(r *room, index int, c command, now time.Time) ([]game.Event, error) {
	return s.playSeat(r, index, c, now, false)
}
func (s *Server) playSeat(r *room, index int, c command, now time.Time, automatic bool) ([]game.Event, error) {
	if r.Status != inProgress {
		return nil, conflict("inactive_game")
	}
	m := r.Match
	if c.Version != m.Version {
		return nil, conflict("stale_state")
	}
	if !r.Members[index].Connected && !(automatic && r.turnBot() == index) {
		return nil, conflict("connection_required")
	}
	var events []game.Event
	var err error
	if c.Kind == "game.trump.select" {
		events, err = m.State.SelectTrump(r.Members[index].Seat, c.Suit)
	} else {
		events, err = m.State.PlayCard(r.Members[index].Seat, c.Card, game.Secure)
	}
	switch err {
	case nil:
	case game.ErrPhase, game.ErrTurn, game.ErrCard, game.ErrSuit, game.ErrTrump:
		return nil, conflict(err.Error())
	default:
		return nil, err
	}
	if m.State.Phase == game.MatchCompleted {
		s.finish(r, now)
	} else {
		s.scheduleTurn(r, now, events)
		events = append(events, s.pauseIfRequired(r, now)...)
	}
	return events, nil
}

func (s *Server) finish(r *room, now time.Time) {
	r.Status = completed
	r.Match.Completed = &now
	r.Match.TurnDeadline, r.Match.RecoveryDeadline = nil, nil
	for i := range r.Members {
		r.Members[i].ReconnectBy = nil
	}
	r.Expires = now.Add(s.cfg.RoomTTL)
}

func (s *Server) abandon(r *room, now time.Time, reason string) []game.Event {
	if err := r.Match.State.Abandon(); err != nil {
		return nil
	}
	s.finish(r, now)
	return one("game.abandoned", map[string]string{"reason": reason})
}
