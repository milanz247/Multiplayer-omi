package server

import (
	"context"
	"database/sql"
	"time"

	"omi/internal/game"
)

const voluntaryDelay = 2 * time.Second
const takeoverDelay = 80 * time.Second
const duoMode = "duo"
const classicMode = "classic"
const botDelay = 200 * time.Millisecond
const botTrickDelay = 450 * time.Millisecond
const botDealDelay = 500 * time.Millisecond

func (r *room) mode() string {
	if r.Mode == duoMode {
		return duoMode
	}
	return classicMode
}

func (r *room) humanCount() int {
	n := 0
	for _, m := range r.Members {
		if !m.Bot {
			n++
		}
	}
	return n
}

func (r *room) turnBot() int {
	if r.Status == inProgress && r.Match != nil &&
		(r.Match.State.Phase == game.Playing || r.Match.State.Phase == game.SelectingTrump) {
		for i, m := range r.Members {
			if (m.Bot && m.ReconnectBy == nil || r.substitute(m)) && m.Seat == r.Match.State.Turn {
				return i
			}
		}
	}
	return -1
}

// A disconnected human retains their identity and seat. After grace, a
// temporary substitute may act while at least one human remains connected.
func (r *room) humanOnline() bool {
	for _, m := range r.Members {
		if !m.Bot && m.Connected {
			return true
		}
	}
	return false
}
func (r *room) substitute(m member) bool {
	return r.Status == inProgress && !m.Bot && !m.Connected && m.ReconnectBy == nil && r.humanOnline()
}

// Each room gets unique bot identities, no login credentials or sockets.
// They remain ordinary seats in the four-player Omi engine and history.
func addDuoBots(r *room, now time.Time) {
	for i, name := range []string{"Amali", "Kasun"} {
		seat := i + 2
		r.Members = append(r.Members, member{
			MemberView: MemberView{profile: profile{ID: uuid(), Name: name}, Seat: seat, Team: seat % 2, Bot: true, Ready: true, Connected: true},
			Joined:     now,
		})
	}
}

func persistDuoBots(ctx context.Context, tx *sql.Tx, r *room) error {
	if r.mode() != duoMode {
		return nil
	}
	if _, err := tx.ExecContext(ctx, "INSERT INTO room_modes (room_id,room_mode) VALUES (?,?)", r.ID, duoMode); err != nil {
		return databaseStep("room_modes.create", err)
	}
	for _, m := range r.Members {
		if !m.Bot {
			continue
		}
		if err := registerBot(ctx, tx, m); err != nil {
			return err
		}
	}
	return nil
}

func registerBot(ctx context.Context, tx *sql.Tx, m member) error {
	if _, err := tx.ExecContext(ctx, "INSERT INTO players (id,display_name,created_at,updated_at,last_seen_at) VALUES (?,?,?,?,?)", m.ID, m.Name, m.Joined, m.Joined, m.Joined); err != nil {
		return databaseStep("bots.create_player", err)
	}
	if _, err := tx.ExecContext(ctx, "INSERT INTO bot_players (player_id) VALUES (?)", m.ID); err != nil {
		return databaseStep("bots.register", err)
	}
	return nil
}

func (s *Server) scheduleTurn(r *room, now time.Time, events []game.Event) {
	delay := s.cfg.Turn
	if r.turnBot() >= 0 {
		delay = botDelay
		for _, e := range events {
			switch e.Type {
			case "game.trick.completed":
				delay = max(delay, botTrickDelay)
			case "game.hand.completed", "game.hand.dealt":
				delay = max(delay, botDealDelay)
			}
		}
	}
	deadline := now.Add(delay)
	r.Match.TurnDeadline = &deadline
}

// The existing indexed deadline worker owns bot turns. A stale worker or
// concurrent command reloads the locked durable room before taking action.
func (s *Server) processDue(r *room, now time.Time) ([]game.Event, error) {
	if events := s.expireDue(r, now); len(events) > 0 {
		return events, nil
	}
	index := r.turnBot()
	if index < 0 || r.Match.TurnDeadline == nil || now.Before(*r.Match.TurnDeadline) {
		return nil, nil
	}
	m := r.Match
	s.botLag.observe(*m.TurnDeadline, nil)
	seat := r.Members[index].Seat
	choice, err := game.ChooseBotAction(m.State.Public(), m.State.Private(seat), seat)
	if err != nil {
		return nil, err
	}
	c := command{Kind: "game.card.play", Version: m.Version, Card: choice.Card}
	if m.State.Phase == game.SelectingTrump {
		c.Kind, c.Suit = "game.trump.select", choice.Suit
	}
	return s.playSeat(r, index, c, now, true)
}
