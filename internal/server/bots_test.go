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

func TestDisconnectedHumanBotTakeoverAndReturn(t *testing.T) {
	s, r, now := fixture(t)
	turn := r.Match.State.Turn
	m := &r.Members[turn]
	s.connectionChange(r, m.ID, m.Connection, false, now)
	if r.Match.State.Phase != game.Paused || r.turnBot() != -1 {
		t.Fatal("grace lost")
	}
	at := now.Add(80 * time.Second)
	if events, err := s.processDue(r, at); err != nil || len(events) == 0 || r.Match.State.Phase != game.SelectingTrump || r.turnBot() != turn {
		t.Fatal("takeover did not resume", err)
	}
	if events, err := s.processDue(r, *r.Match.TurnDeadline); err != nil || len(events) == 0 || r.Match.State.Phase != game.Playing {
		t.Fatal("substitute failed to choose trump", err)
	}
	if m.Bot || m.Connected || !r.substitute(*m) {
		t.Fatal("identity changed")
	}
	// Reconnect before bot's next card and restore the original player's full timer.
	r.Match.State.Turn = turn
	s.scheduleTurn(r, at, nil)
	s.connectionChange(r, m.ID, "returned", true, at.Add(time.Millisecond))
	if r.turnBot() != -1 || !m.Connected || !r.Match.TurnDeadline.Equal(at.Add(time.Millisecond+s.cfg.Turn)) {
		t.Fatal("human did not regain seat and timer")
	}
}

func TestVoluntaryLeaveWaitsTwoSeconds(t *testing.T) {
	s, r, now := fixture(t)
	seat := r.Match.State.Turn
	old := r.Members[seat]
	r.Host = old.ID
	if _, err := s.apply(r, old.ID, command{Kind: "game.leave", Game: r.Match.ID}, now); err != nil {
		t.Fatal(err)
	}
	if r.Host == old.ID || r.index(old.ID) >= 0 || len(r.Members) != 4 || r.Match.State.Phase != game.Paused {
		t.Fatal("seat or host not replaced")
	}
	if ev, err := s.processDue(r, now.Add(1999*time.Millisecond)); err != nil || len(ev) > 0 || r.turnBot() != -1 {
		t.Fatal("early substitute")
	}
	if _, err := s.processDue(r, now.Add(2*time.Second)); err != nil || r.turnBot() != seat {
		t.Fatal("no substitute")
	}
	if _, err := s.processDue(r, *r.Match.TurnDeadline); err != nil || r.Match.State.Phase != game.Playing {
		t.Fatal("bot did not play")
	}
}
