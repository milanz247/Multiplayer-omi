package server

import (
	"testing"
	"time"

	"omi/internal/game"
)

func TestDuoBotTurnsAndHumanHost(t *testing.T) {
	s, r, now := fixture(t)
	r.Mode = duoMode
	r.Members[2].Bot, r.Members[3].Bot = true, true
	r.Members[2].Connection, r.Members[3].Connection = "", ""
	m := r.Match
	m.State.Turn = 2
	m.State.Dealer = 1
	s.scheduleTurn(r, now, nil)
	if r.turnBot() != 2 || !m.TurnDeadline.Equal(now.Add(botDelay)) {
		t.Fatal("bot action not scheduled")
	}
	if events, err := s.processDue(r, now); len(events) != 0 || err != nil {
		t.Fatal("bot moved early", err)
	}
	if _, err := s.apply(r, r.Members[2].ID, command{Kind: "game.trump.select", Version: m.Version, Suit: "S"}, now); err == nil {
		t.Fatal("external bot action accepted")
	}
	deadline := *m.TurnDeadline
	if events, err := s.processDue(r, deadline); len(events) == 0 || err != nil || m.State.Phase != game.Playing {
		t.Fatal("bot did not choose trump on schedule", err)
	}
	// A bot's overdue action is never interpreted as a human timeout.
	s.scheduleTurn(r, deadline, nil)
	if events := s.expireDue(r, deadline.Add(10*time.Minute)); len(events) != 0 {
		t.Fatal("bot timed out")
	}
	r.Status = completed
	s.remove(r, r.index("A"), now)
	if r.Host != "B" || r.humanCount() != 1 {
		t.Fatal("host transferred to a bot")
	}
	s.remove(r, r.index("B"), now)
	if r.Status != closed || len(r.Members) != 0 {
		t.Fatal("bot-only room left active")
	}
}

func TestBotPacingKeepsHumanTurnDuration(t *testing.T) {
	s, r, now := fixture(t)
	r.Mode = duoMode
	r.Members[2].Bot = true
	r.Match.State.Turn = 2
	for _, tc := range []struct {
		kind string
		want time.Duration
	}{
		{"game.card.played", botDelay},
		{"game.trick.completed", botTrickDelay},
		{"game.hand.dealt", botDealDelay},
	} {
		s.scheduleTurn(r, now, []game.Event{{Type: tc.kind}})
		if got := r.Match.TurnDeadline.Sub(now); got != tc.want || got > 750*time.Millisecond {
			t.Fatalf("%s: delay %v, want %v", tc.kind, got, tc.want)
		}
	}
	r.Match.State.Turn = 0
	s.scheduleTurn(r, now, nil)
	if got := r.Match.TurnDeadline.Sub(now); got != s.cfg.Turn {
		t.Fatalf("human turn duration changed: %v", got)
	}
}
