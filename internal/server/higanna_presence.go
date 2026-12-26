package server

import (
	"context"
	"encoding/json"
	"time"
)

func (r *higRoom) markAway(seat int, now time.Time, left bool) {
	p := &r.Players[seat]
	if p.AwayUntil == 0 {
		p.AwayUntil = now.Add(takeoverDelay).UnixMilli()
	}
	p.Left = left
	r.Version++
}

func (r *higRoom) returnSeat(seat int) {
	p := &r.Players[seat]
	p.AwayUntil, p.Left, p.Bot = 0, false, false
	r.offlineSince[seat] = time.Time{}
	r.Version++
}

func (s *Server) pushHiganna(r *higRoom, skip string) {
	for j, id := range r.ids {
		if id == "" || id == skip || r.Players[j].Left {
			continue
		}
		if data, err := json.Marshal(r.snapshot(j)); err == nil {
			s.hub.send(id, newEvent("president.snapshot", json.RawMessage(data)))
		}
	}
}

// Only human seats have an ID. Do not time out a connected player thinking
// about a move. A returning socket must poll the table to reclaim a seat.
func (s *Server) checkHigannaPresence(ctx context.Context, now time.Time) {
	h := &s.hig
	h.Lock()
	defer h.Unlock()
	for code, r := range h.rooms {
		if h.pending[code] != nil || r.Phase == "waiting" || !now.Before(r.expires) {
			continue
		}
		var next *higRoom
		for seat, id := range r.ids {
			p := r.Players[seat]
			if p.Bot {
				continue
			}
			if p.AwayUntil == 0 {
				if s.hub.connection(id) != "" {
					r.offlineSince[seat] = time.Time{}
					continue
				}
				if r.offlineSince[seat].IsZero() {
					r.offlineSince[seat] = now
					continue
				}
				// Ignore short socket replacements during token refresh.
				if now.Sub(r.offlineSince[seat]) < 3*time.Second {
					continue
				}
				if next == nil {
					next = cloneHigRoom(r)
				}
				next.markAway(seat, r.offlineSince[seat], false)
			} else if now.UnixMilli() >= p.AwayUntil {
				if next == nil {
					next = cloneHigRoom(r)
				}
				next.Players[seat].Bot = true
				next.Version++
			}
		}
		if next == nil {
			continue
		}
		if err := s.saveHiganna(ctx, next); err != nil {
			s.report("higanna_presence", err)
			continue
		}
		h.rooms[code], h.voices[next.voiceID] = next, next
		s.pushHiganna(next, "")
	}
}
