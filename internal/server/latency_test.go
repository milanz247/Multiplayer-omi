package server

import "testing"

func TestPeerFrame(t *testing.T) {
	p := &peer{out: make(chan event, 10)}
	first := event{Version: 1}
	for i := int64(2); i <= 10; i++ {
		p.out <- event{Version: i}
	}
	if p.frame(first).(event).Version != 1 || len(p.out) != 9 {
		t.Fatal("legacy frame drained queued events")
	}
	p.batch = true
	batch := p.frame(first).([]event)
	if len(batch) != 8 || len(p.out) != 2 {
		t.Fatal("incorrect batch bound")
	}
	for i, e := range batch {
		if e.Version != int64(i+1) {
			t.Fatal("event reordered")
		}
	}
	if p.frame(<-p.out).([]event)[1].Version != 10 || p.frame(first).(event).Version != 1 {
		t.Fatal("tail or single event lost")
	}
}
