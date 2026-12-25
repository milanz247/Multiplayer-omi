package server

import (
	"context"
	"encoding/json"
	"errors"
	"net/http/httptest"
	"omi/internal/higanna"
	"strings"
	"testing"
	"time"
)

func TestHigannaPushPrivateAndImmediate(t *testing.T) {
	s := &Server{}
	g := higanna.New("A", 3, 0)
	g.Code = "123456"
	g.Players[1].Name = "B"
	g.Players[2].Name = "C"
	for i := range g.Players {
		g.Players[i].Ready = true
	}
	s.hig.rooms = map[string]*higRoom{g.Code: {Game: g, voiceID: "test-room", ids: []string{"a", "b", "c"}, expires: time.Now().Add(time.Hour)}}
	s.hub.peers = map[string]*peer{}
	for _, id := range []string{"a", "b", "c", "outsider"} {
		s.hub.peers[id] = &peer{out: make(chan event, 3)}
	}
	request := func(body string) {
		r := httptest.NewRequest("POST", "/api/v1/higanna", strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		if _, err := s.applyHiganna(r, identity{Player: "a"}, func(context.Context, *higRoom) error { return nil }); err != nil {
			t.Fatal(err)
		}
	}
	request(`{"Kind":"start","Code":"123456","Version":0}`)
	request(`{"Kind":"poll","Code":"123456"}`)
	for id, p := range s.hub.peers {
		if id == "outsider" || id == "a" {
			if len(p.out) != 0 {
				t.Fatal("unexpected recipient")
			}
			continue
		}
		if len(p.out) != 1 {
			t.Fatal("expected one push before polling")
		}
		e := <-p.out
		seat := 1
		if id == "c" {
			seat = 2
		}
		want, _ := json.Marshal(struct {
			higanna.Snapshot
			VoiceID    string
			VoiceSeats []string
		}{s.hig.rooms[g.Code].Snapshot(seat), "test-room", []string{"a", "b", "c"}})
		if e.Type != "higanna.snapshot" || string(e.Payload.(json.RawMessage)) != string(want) {
			t.Fatal("wrong private view")
		}
	}
}

func TestHigannaFailedWriteDoesNotPublish(t *testing.T) {
	s := &Server{}
	g := higanna.New("host", 3, 0)
	g.Code = "123456"
	g.Players[1].Name = "B"
	g.Players[2].Name = "C"
	for i := range g.Players {
		g.Players[i].Ready = true
	}
	s.hig.rooms = map[string]*higRoom{g.Code: {Game: g, ids: []string{"a", "b", "c"}, expires: time.Now().Add(time.Hour)}}
	p := &peer{out: make(chan event, 3)}
	s.hub.peers = map[string]*peer{"b": p}
	r := httptest.NewRequest("POST", "/api/v1/higanna", strings.NewReader(`{"Kind":"start","Code":"123456","Version":0}`))
	r.Header.Set("Content-Type", "application/json")
	_, err := s.applyHiganna(r, identity{Player: "a"}, func(context.Context, *higRoom) error { return errors.New("db unavailable") })
	if err == nil || g.Phase != "waiting" || g.Version != 0 || len(p.out) > 0 || s.hig.rooms[g.Code].Game != g {
		t.Fatal("uncommitted state visible")
	}
}
