package server

import (
	"context"
	"time"
)

const presidentThink = 500 * time.Millisecond

func (r *presidentRoom) botDue(now time.Time) bool {
	if (r.Phase != "play" && r.Phase != "exchange") || r.Turn < 0 ||
		r.Turn >= len(r.Players) || !r.Players[r.Turn].Bot ||
		now.Before(r.botAt) || !now.Before(r.expires) {
		return false
	}
	for _, p := range r.Players {
		if !p.Bot && !p.Left && p.AwayUntil == 0 {
			return true
		}
	}
	return false
}

// Keep database waits off the Omi deadline loop. At most one outstanding
// write per code, using the same reservation as applyPresident.
func (s *Server) runPresidentBots(ctx context.Context) {
	tick := time.NewTicker(100 * time.Millisecond)
	defer tick.Stop()
	h := &s.president
	var due []string
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-tick.C:
			due = due[:0]
			h.Lock()
			for code, r := range h.rooms {
				if h.pending[code] == nil && r.botDue(now) {
					due = append(due, code)
				}
			}
			h.Unlock()
			for _, code := range due {
				if ctx.Err() != nil {
					return
				}
				s.advancePresidentBot(ctx, code, s.savePresident)
			}
		}
	}
}

func (s *Server) advancePresidentBot(ctx context.Context, code string, save func(context.Context, *presidentRoom) error) {
	h := &s.president
	h.Lock()
	r := h.rooms[code]
	start := time.Now()
	if r == nil || h.pending[code] != nil || !r.botDue(start) {
		h.Unlock()
		return
	}
	next := clonePresidentRoom(r)
	if !next.Bot() {
		r.botAt = start.Add(time.Second)
		h.Unlock()
		return
	}
	next.botAt = start.Add(presidentThink)
	if h.pending == nil {
		h.pending = make(map[string]chan struct{})
	}
	h.pending[code] = make(chan struct{})
	h.Unlock()

	writeCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
	err := save(writeCtx, next)
	cancel()
	s.presidentBotMetrics.observe(start, err)
	h.Lock()
	defer h.Unlock()
	close(h.pending[code])
	delete(h.pending, code)
	if err != nil {
		r.botAt = time.Now().Add(time.Second)
		s.report("president_bot", err)
		return
	}
	h.rooms[code], h.voices[next.voiceID] = next, next
	s.pushPresident(next, "")
}
