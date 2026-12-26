package server

import (
	"context"
	"omi/internal/president"
	"testing"
	"time"
)

func TestScheduledBotCommitsWithoutPoll(t *testing.T) {
	g := president.New("Host", 3, 1)
	g.Players[1].Name = "Guest"
	if !g.Apply(0, president.Move{Kind: "start", Version: g.Version}) {
		t.Fatal("start")
	}
	g.Players[g.Turn].Bot = true
	r := &presidentRoom{Game: g, expires: time.Now().Add(time.Hour)}
	s := &Server{}
	s.president.rooms = map[string]*presidentRoom{"123456": r}
	s.president.voices = map[string]*presidentRoom{}
	save := func(ctx context.Context, next *presidentRoom) error {
		if next.Version <= r.Version || s.president.rooms["123456"] != r {
			t.Fatal("published before commit or failed to move")
		}
		return ctx.Err()
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	s.advancePresidentBot(ctx, "123456", save)
	if s.president.rooms["123456"] != r || r.botDue(time.Now()) {
		t.Fatal("failed write published or retry not delayed")
	}
	r.botAt = time.Time{}
	s.advancePresidentBot(t.Context(), "123456", save)
	if s.president.rooms["123456"].Version <= r.Version || len(s.president.pending) != 0 {
		t.Fatal("bot did not commit")
	}
}

func TestPresidentVoiceExcludesDepartures(t *testing.T) {
	now := time.Now()
	r := &presidentRoom{Game: president.New("Host", 3, 0), ids: []string{"a", "b", "c"}, expires: now.Add(time.Hour)}
	r.Phase = "play"
	r.Players[1].Left = true
	r.Players[2].Bot = true
	for _, id := range []string{"b", "c"} {
		if _, ok := r.voiceView(id, now); ok {
			t.Fatal("inactive participant retained voice access")
		}
	}
	if view, ok := r.voiceView("a", now); !ok || len(view.Members) != 1 {
		t.Fatal("invalid active roster")
	}
}
