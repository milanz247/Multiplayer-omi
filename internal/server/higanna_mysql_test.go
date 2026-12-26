package server

import (
	"omi/internal/higanna"
	"reflect"
	"testing"
	"time"
)

func TestMySQLHigannaRestart(t *testing.T) {
	s := mysqlTest(t)
	a, b, c, outsider := s.player(t), s.player(t), s.player(t), s.player(t)
	type snapshot struct {
		higanna.Snapshot
		VoiceID    string
		VoiceSeats []string
	}
	var first, second, third snapshot
	a.http("POST", "/higanna", map[string]any{"Kind": "create", "Size": 3, "Packs": 2}, 200, &first)
	code := first.Code
	b.http("POST", "/higanna", map[string]any{"Kind": "join", "Code": code}, 200, &second)
	c.http("POST", "/higanna", map[string]any{"Kind": "join", "Code": code}, 200, &third)
	ready := map[string]any{"Kind": "ready", "Code": code}
	a.http("POST", "/higanna", ready, 200, &first)
	b.http("POST", "/higanna", ready, 200, &second)
	c.http("POST", "/higanna", ready, 200, &third)
	a.http("POST", "/higanna", map[string]any{"Kind": "start", "Code": code, "Version": third.Version}, 200, &first)
	var check map[string]int
	a.http("POST", "/higanna", map[string]any{"Kind": "poll", "Code": code, "Version": first.Version}, 200, &check)
	if len(check) != 1 || check["Unchanged"] != first.Version {
		t.Fatal("unchanged poll returned a full hand")
	}
	var card int
	for _, id := range first.Hand {
		if id%54 < 52 {
			card = id
			break
		}
	}
	before := first.Version
	a.http("POST", "/higanna", map[string]any{"Kind": "play_or_options", "Code": code, "Version": first.Version, "Cards": []int{card}}, 200, &first)
	if first.Version != before+1 || len(first.Hand) != 35 {
		t.Fatal("single interpretation should commit exactly once")
	}
	b.http("POST", "/higanna", map[string]any{"Kind": "poll", "Code": code, "Version": before}, 200, &second)
	outsider.http("POST", "/higanna", map[string]any{"Kind": "poll", "Code": code}, 404, nil)
	s.stop()
	s.boot(t)
	var restored snapshot
	b.http("POST", "/higanna", map[string]any{"Kind": "poll", "Code": code}, 200, &restored)
	if restored.Packs != 2 || len(restored.Hand) != 36 || !reflect.DeepEqual(second, restored) {
		t.Fatal("private snapshot or voice identity changed on restart")
	}
	c.http("POST", "/higanna", map[string]any{"Kind": "poll", "Code": code}, 200, &third)
	if third.Me != 2 || third.Version != restored.Version {
		t.Fatal("seat or version changed")
	}
	b.http("POST", "/higanna", map[string]any{"Kind": "leave", "Code": code}, 200, nil)
	b.http("POST", "/higanna", map[string]any{"Kind": "join", "Code": code}, 200, &restored)
	if restored.Players[restored.Me].Bot || restored.Me != 1 {
		t.Fatal("human seat replaced")
	}
	a.http("POST", "/higanna", map[string]any{"Kind": "leave", "Code": code}, 200, nil)
	s.stop()
	s.boot(t)
	b.http("POST", "/higanna", map[string]any{"Kind": "poll", "Code": code}, 200, &restored)
	if !restored.Players[0].Left || restored.Players[0].Bot {
		t.Fatal("host seat lost")
	}
	at := time.UnixMilli(restored.Players[0].AwayUntil)
	b.connect()
	c.connect()
	s.app.checkHigannaPresence(t.Context(), at.Add(-time.Millisecond))
	b.http("POST", "/higanna", map[string]any{"Kind": "poll", "Code": code}, 200, &restored)
	if restored.Players[0].Bot {
		t.Fatal("early bot")
	}
	s.app.checkHigannaPresence(t.Context(), at)
	b.http("POST", "/higanna", map[string]any{"Kind": "poll", "Code": code}, 200, &restored)
	if !restored.Players[0].Bot {
		t.Fatal("host not covered")
	}
	a.http("POST", "/higanna", map[string]any{"Kind": "join", "Code": code}, 200, &first)
	if first.Me != 0 || first.Players[0].Bot || first.Players[0].AwayUntil != 0 {
		t.Fatal("host could not return")
	}
}
