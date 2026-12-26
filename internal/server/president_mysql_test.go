package server

import (
	"omi/internal/president"
	"reflect"
	"testing"
	"time"
)

func TestMySQLPresidentRestart(t *testing.T) {
	s := mysqlTest(t)
	a, b, c, outsider := s.player(t), s.player(t), s.player(t), s.player(t)
	type snapshot struct {
		president.Snapshot
		VoiceID    string
		VoiceSeats []string
	}
	var first, second, third snapshot
	a.http("POST", "/president", map[string]any{"Kind": "create", "Size": 3, "Packs": 2}, 200, &first)
	code := first.Code
	b.http("POST", "/president", map[string]any{"Kind": "join", "Code": code}, 200, &second)
	c.http("POST", "/president", map[string]any{"Kind": "join", "Code": code}, 200, &third)
	ready := map[string]any{"Kind": "ready", "Code": code}
	a.http("POST", "/president", ready, 200, &first)
	b.http("POST", "/president", ready, 200, &second)
	c.http("POST", "/president", ready, 200, &third)
	a.http("POST", "/president", map[string]any{"Kind": "start", "Code": code, "Version": third.Version}, 200, &first)
	var check map[string]int
	a.http("POST", "/president", map[string]any{"Kind": "poll", "Code": code, "Version": first.Version}, 200, &check)
	if len(check) != 1 || check["Unchanged"] != first.Version {
		t.Fatal("unchanged poll returned a full hand")
	}
	before := first.Version
	move := map[string]any{"Kind":"play","Code":code,"Version":before,"Cards":[]int{0}}
	var played snapshot
	switch first.Turn {
	case 0:
		a.http("POST","/president",move,200,&played)
	case 1:
		b.http("POST","/president",move,200,&played)
	case 2:
		c.http("POST","/president",move,200,&played)
	}
	if played.Version != before+1 || len(played.Hand)!=first.Players[first.Turn].Count-1 {
		t.Fatal("opening club must commit exactly once")
	}
	b.http("POST", "/president", map[string]any{"Kind": "poll", "Code": code, "Version": before}, 200, &second)
	outsider.http("POST", "/president", map[string]any{"Kind": "poll", "Code": code}, 404, nil)
	s.stop()
	s.boot(t)
	var restored snapshot
	b.http("POST", "/president", map[string]any{"Kind": "poll", "Code": code}, 200, &restored)
	if restored.Packs != 2 || len(restored.Hand) != played.Players[1].Count || !reflect.DeepEqual(second, restored) {
		t.Fatal("private snapshot or voice identity changed on restart")
	}
	c.http("POST", "/president", map[string]any{"Kind": "poll", "Code": code}, 200, &third)
	if third.Me != 2 || third.Version != restored.Version {
		t.Fatal("seat or version changed")
	}
	b.http("POST", "/president", map[string]any{"Kind": "leave", "Code": code}, 200, nil)
	b.http("POST", "/president", map[string]any{"Kind": "join", "Code": code}, 200, &restored)
	if restored.Players[restored.Me].Bot || restored.Me != 1 {
		t.Fatal("human seat replaced")
	}
	a.http("POST", "/president", map[string]any{"Kind": "leave", "Code": code}, 200, nil)
	s.stop()
	s.boot(t)
	b.http("POST", "/president", map[string]any{"Kind": "poll", "Code": code}, 200, &restored)
	if !restored.Players[0].Left || restored.Players[0].Bot {
		t.Fatal("host seat lost")
	}
	at := time.UnixMilli(restored.Players[0].AwayUntil)
	b.connect()
	c.connect()
	s.app.checkPresidentPresence(t.Context(), at.Add(-time.Millisecond))
	b.http("POST", "/president", map[string]any{"Kind": "poll", "Code": code}, 200, &restored)
	if restored.Players[0].Bot {
		t.Fatal("early bot")
	}
	s.app.checkPresidentPresence(t.Context(), at)
	b.http("POST", "/president", map[string]any{"Kind": "poll", "Code": code}, 200, &restored)
	if !restored.Players[0].Bot {
		t.Fatal("host not covered")
	}
	a.http("POST", "/president", map[string]any{"Kind": "join", "Code": code}, 200, &first)
	if first.Me != 0 || first.Players[0].Bot || first.Players[0].AwayUntil != 0 {
		t.Fatal("host could not return")
	}
}
