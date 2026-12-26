package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http/httptest"
	"omi/internal/president"
	"strings"
	"testing"
	"time"
)

func TestPresidentPushPrivateAndImmediate(t *testing.T) {
	s := &Server{}
	g := president.New("A", 3, 0)
	g.Code = "123456"
	g.Players[1].Name = "B"
	g.Players[2].Name = "C"
	for i := range g.Players {
		g.Players[i].Ready = true
	}
	s.president.rooms = map[string]*presidentRoom{g.Code: {Game: g, voiceID: "test-room", ids: []string{"a", "b", "c"}, expires: time.Now().Add(time.Hour)}}
	s.hub.peers = map[string]*peer{}
	for _, id := range []string{"a", "b", "c", "outsider"} {
		s.hub.peers[id] = &peer{out: make(chan event, 3)}
	}
	request := func(body string) {
		r := httptest.NewRequest("POST", "/api/v1/president", strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		if _, err := s.applyPresident(r, identity{Player: "a"}, func(context.Context, *presidentRoom) error { return nil }); err != nil {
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
			president.Snapshot
			VoiceID    string
			VoiceSeats []string
		}{s.president.rooms[g.Code].Snapshot(seat), "test-room", []string{"a", "b", "c"}})
		if e.Type != "president.snapshot" || string(e.Payload.(json.RawMessage)) != string(want) {
			t.Fatal("wrong private view")
		}
	}
}

func TestPresidentFailedWriteDoesNotPublish(t *testing.T) {
	s := &Server{}
	g := president.New("host", 3, 0)
	g.Code = "123456"
	g.Players[1].Name = "B"
	g.Players[2].Name = "C"
	for i := range g.Players {
		g.Players[i].Ready = true
	}
	s.president.rooms = map[string]*presidentRoom{g.Code: {Game: g, ids: []string{"a", "b", "c"}, expires: time.Now().Add(time.Hour)}}
	p := &peer{out: make(chan event, 3)}
	s.hub.peers = map[string]*peer{"b": p}
	r := httptest.NewRequest("POST", "/api/v1/president", strings.NewReader(`{"Kind":"start","Code":"123456","Version":0}`))
	r.Header.Set("Content-Type", "application/json")
	_, err := s.applyPresident(r, identity{Player: "a"}, func(context.Context, *presidentRoom) error { return errors.New("db unavailable") })
	if err == nil || g.Phase != "waiting" || g.Version != 0 || len(p.out) > 0 || s.president.rooms[g.Code].Game != g {
		t.Fatal("uncommitted state visible")
	}
}

func TestIndependentPresidentWrites(t *testing.T) {
	s := &Server{}
	s.president.rooms = map[string]*presidentRoom{}
	const count = 32
	started := make(chan bool, count)
	release := make(chan struct{})
	done := make(chan error, count)
	defer func() { if release != nil { close(release) } }()
	for i := range count {
		code := fmt.Sprintf("%06d", i)
		g := president.New("host", 3, 2)
		g.Code = code
		s.president.rooms[code] = &presidentRoom{Game:g, ids:[]string{"a"}, voiceID:code, expires:time.Now().Add(time.Hour)}
	}
	for i := range count {
		code := fmt.Sprintf("%06d", i)
		go func() {
			r := httptest.NewRequest("POST", "/", strings.NewReader(`{"Kind":"ready","Code":"`+code+`"}`))
			r.Header.Set("Content-Type","application/json")
			_, err := s.applyPresident(r, identity{Player:"a"}, func(context.Context,*presidentRoom) error {
				started <- true
				<-release
				return nil
			})
			done <- err
		}()
	}
	for range count {
		select {
		case <-started:
		case err := <-done:
			t.Fatalf("unexpected early return: %v",err)
		case <-time.After(3*time.Second):
			t.Fatal("unrelated rooms blocked")
		}
	}
	close(release)
	for range count {
		if err := <-done; err != nil { t.Error(err) }
	}
	release = nil
}

// Exercise the same private hand rendering and JSON encoding used by pushPresident.
func BenchmarkPresidentDelivery(b *testing.B) {
	g := president.NewTable("host", 10, 9, 2)
	g.Players[0].Ready = true
	if !g.Apply(0, president.Move{Kind: "start"}) {
		b.Fatal("could not start table")
	}
	r := &presidentRoom{Game: g, ids: make([]string, 10)}
	b.ReportAllocs()
	for b.Loop() {
		for seat := range g.Players {
			if _, err := json.Marshal(r.snapshot(seat)); err != nil {
				b.Fatal(err)
			}
		}
	}
}
