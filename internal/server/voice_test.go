package server

import (
	"strings"
	"testing"
	"time"

	"omi/internal/config"
	"omi/internal/president"
)

func TestVoiceRoomIsolationAndSessionRotation(t *testing.T) {
	a := &peer{identity: identity{Player: "a"}, out: make(chan event, 32), done: make(chan struct{})}
	b := &peer{identity: identity{Player: "b"}, out: make(chan event, 32), done: make(chan struct{})}
	c := &peer{identity: identity{Player: "c"}, out: make(chan event, 32), done: make(chan struct{})}
	h := hub{peers: map[string]*peer{"a": a, "b": b, "c": c}}
	room := RoomView{ID: "room-a", Members: []MemberView{{profile: profile{ID: "a"}}, {profile: profile{ID: "b"}}}}
	h.joinVoice(a, room, "session-a", nil)
	h.joinVoice(b, room, "session-b", nil)
	h.joinVoice(c, RoomView{ID: "room-b", Members: []MemberView{{profile: profile{ID: "c"}}}}, "session-c", nil)
	drain := func(p *peer) {
		for len(p.out) > 0 { <-p.out }
	}
	drain(a)
	drain(b)
	drain(c)
	signal := voiceSignal{Session: "session-a", Target: "b", TargetSession: "session-b", Description: voiceOffer{Type: "offer", SDP: "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111"}}
	if !h.signalVoice(a, room, signal) || len(b.out) != 1 || len(a.out) != 0 || len(c.out) != 0 {
		t.Fatal("signal was not delivered exclusively to the intended peer")
	}
	if e := <-b.out; e.Type != "voice.signal" || e.Room != room.ID {
		t.Fatal("incorrect signal envelope")
	}
	signal.Target, signal.TargetSession = "c", "session-c"
	if h.signalVoice(a, room, signal) || len(c.out) != 0 {
		t.Fatal("cross-room signal accepted")
	}
	signal.Target, signal.TargetSession = "b", "session-b"
	h.joinVoice(b, room, "session-b-new", nil)
	drain(a)
	drain(b)
	if h.signalVoice(a, room, signal) {
		t.Fatal("stale target session accepted")
	}
	signal.TargetSession = "session-b-new"
	if !h.signalVoice(a, room, signal) {
		t.Fatal("current target session rejected")
	}
	drain(b)
	h.removeVoice("b", room.ID)
	if h.signalVoice(a, room, signal) || len(b.out) != 0 {
		t.Fatal("departed peer received a signal")
	}
	if len(a.out) != 1 || (<-a.out).Type != "voice.peer" {
		t.Fatal("remaining peer was not notified")
	}
}

func TestVoiceSignalAndICE(t *testing.T) {
	id := "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa"
	signal := voiceSignal{Session: id, Target: id, TargetSession: id, Description: voiceOffer{Type: "offer", SDP: "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111"}}
	if !validVoiceSignal(signal) { t.Fatal("audio offer rejected") }
	signal.Description.SDP += "\r\nm=video 9 UDP/TLS/RTP/SAVPF 100"
	if validVoiceSignal(signal) { t.Fatal("video accepted") }
	s := Server{cfg: config.Config{VoiceSTUN: []string{"stun:example.org"}, VoiceTURN: []string{"turn:example.org"}, VoiceTURNSecret: strings.Repeat("a", 32)}}
	now := time.Unix(1000, 0)
	ice := s.voiceICE(id, now)
	if len(ice) != 2 || ice[1].Username != "8200:"+id || ice[1].Credential == "" || strings.Contains(ice[1].Credential, s.cfg.VoiceTURNSecret) {
		t.Fatal("missing time-limited TURN credentials")
	}
}

func TestPresidentVoiceMembership(t *testing.T) {
	now := time.Now()
	r := &presidentRoom{Game: president.New("Host", 5, 1), voiceID: uuid(), ids: []string{"a", "b", "", "d"}, expires: now.Add(time.Hour)}
	if _, ok := r.voiceView("a", now); ok { t.Fatal("waiting room joined voice") }
	r.Phase = "playing"
	for _, id := range []string{"", "outsider"} {
		if _, ok := r.voiceView(id, now); ok { t.Fatal("non-member joined voice") }
	}
	room, ok := r.voiceView("d", now)
	if !ok || room.ID != r.voiceID || len(room.Members) != 3 { t.Fatal("wrong human voice roster") }
	if _, ok := r.voiceView("a", r.expires); ok { t.Fatal("expired room joined voice") }
}
