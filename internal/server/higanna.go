package server

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"math/big"
	"net/http"
	"omi/internal/higanna"
	"slices"
	"sync"
	"time"
)

type higRoom struct {
	*higanna.Game
	voiceID        string
	ids            []string
	expires, botAt time.Time
	offlineSince   [10]time.Time
}
type higRooms struct {
	sync.Mutex
	pending map[string]chan struct{}
	rooms  map[string]*higRoom
	voices map[string]*higRoom
}

func (s *Server) higMove(r *http.Request, i identity) (result any, err error) {
	start := time.Now()
	defer func() { s.observeHiganna(start, err) }()
	return s.applyHiganna(r, i, s.saveHiganna)
}

// Mutate a copy and publish only after the database write succeeds.
func (s *Server) applyHiganna(r *http.Request, i identity, save func(context.Context, *higRoom) error) (result any, err error) {
	var m struct {
		higanna.Move
		Code              string
		Size, Bots, Packs int
	}
	if err := readBody(r, &m, false); err != nil {
		return nil, err
	}
	if m.Kind == "play" || m.Kind == "play_or_options" {
		start := time.Now()
		defer func() { s.higMoveMetrics.observe(start, err) }()
	}
	var name, avatar string
	if m.Kind == "create" || m.Kind == "join" {
		if !s.allowJoin(s.ip(r), i.Player) {
			return nil, limited
		}
		user, err := s.player(r.Context(), i.Player)
		if err != nil {
			return nil, err
		}
		name, avatar = user.Name, user.Avatar
	}
	h := &s.hig
	h.Lock()
	defer h.Unlock()
	if h.pending == nil {
		h.pending = make(map[string]chan struct{})
	}
	for m.Kind != "create" && h.pending[m.Code] != nil {
		done := h.pending[m.Code]
		h.Unlock()
		select {
		case <-done:
		case <-r.Context().Done():
			h.Lock()
			return nil, r.Context().Err()
		}
		h.Lock()
	}
	if h.rooms == nil {
		h.rooms = map[string]*higRoom{}
		h.voices = map[string]*higRoom{}
	}
	now := time.Now().UTC()
	var room *higRoom
	old := h.rooms[m.Code]
	if m.Kind == "create" {
		if len(h.rooms)+len(h.pending) >= 2048 {
			return nil, limited
		}
		g := higanna.NewTable(name, m.Size, m.Bots, m.Packs)
		if g == nil || m.Bots >= m.Size-1 {
			return nil, invalid("room_size")
		}
		for {
			v, err := rand.Int(rand.Reader, big.NewInt(1000000))
			if err != nil {
				return nil, err
			}
			g.Code = fmt.Sprintf("%06d", v)
			if h.rooms[g.Code] == nil && h.pending[g.Code] == nil {
				break
			}
		}
		m.Code = g.Code
		g.Players[0].Avatar = avatar
		old = nil
		room = &higRoom{Game: g, voiceID: uuid(), ids: []string{i.Player}, expires: now.Add(time.Hour), botAt: now}
	} else {
		if old == nil || !now.Before(old.expires) {
			return nil, missing
		}
		room = old
	}
	seat := slices.Index(room.ids, i.Player)
	if seat >= 0 && room.Players[seat].Left && m.Kind != "join" && m.Kind != "leave" {
		return nil, missing
	}
	returning := seat >= 0 && room.Players[seat].AwayUntil != 0 && (m.Kind == "join" || m.Kind == "poll" && s.hub.connection(i.Player) != "")
	if m.Kind == "options" || m.Kind == "play_or_options" {
		if seat < 0 {
			return nil, missing
		}
		if room.Version != m.Version {
			return nil, conflict("stale_state")
		}
		options := room.Options(seat, m.Cards)
		if m.Kind == "options" || len(options) != 1 {
			return map[string]any{"Options": options}, nil
		}
		// Apply resolves the unique interpretation under the same room lock.
		m.Kind, m.As = "play", nil
	}
	// Read-only polls don't serialize or write a full room on every heartbeat.
	if !returning && m.Kind == "poll" && seat >= 0 && (room.Turn < 0 || !room.Players[room.Turn].Bot || now.Before(room.botAt)) && room.expires.Sub(now) > 59*time.Minute {
		if m.Version > 0 && m.Version == room.Version {
			return map[string]int{"Unchanged": room.Version}, nil
		}
		data, err := json.Marshal(room.snapshot(seat))
		return json.RawMessage(data), err
	}
	if old != nil {
		room = cloneHigRoom(old)
	}
	if seat < 0 {
		if m.Kind != "join" {
			return nil, missing
		}
		seat = len(room.ids)
		if room.Phase != "waiting" || seat >= len(room.Players) || room.Players[seat].Bot {
			return nil, conflict("room_not_ready")
		}
		room.ids = append(room.ids, i.Player)
		room.Players[seat].Name = name
		room.Players[seat].Avatar = avatar
		room.Version++
	}
	if returning {
		room.returnSeat(seat)
	}
	switch m.Kind {
	case "leave":
		if seat == 0 && room.Phase == "waiting" {
			if _, err := s.db.ExecContext(r.Context(), "DELETE FROM higanna_rooms WHERE room_code=?", m.Code); err != nil {
				return nil, err
			}
			s.closeHigRoom(m.Code, room)
			return struct{}{}, nil
		}
		if room.Phase == "waiting" {
			room.ids = slices.Delete(room.ids, seat, seat+1)
			copy(room.Players[seat:], room.Players[seat+1:len(room.ids)+1])
			room.Players[len(room.ids)] = higanna.Player{}
			room.Version++
		} else {
			room.markAway(seat, now, true)
		}
	case "join", "create":
	case "poll":
		if now.After(room.botAt) && room.Bot() {
			room.botAt = now.Add(750 * time.Millisecond)
		}
	default:
		// Other seats can confirm simultaneously without invalidating this intent.
		if m.Kind == "ready" || m.Kind == "unready" {
			m.Version = room.Version
		}
		if room.Players[seat].Bot || room.Version != m.Version {
			return nil, conflict("stale_state")
		}
		if !room.Apply(seat, m.Move) {
			return nil, invalid("illegal_move")
		}
		room.botAt = now.Add(750 * time.Millisecond)
	}
	room.expires = now.Add(time.Hour)
	// Reserve only this code while MySQL commits the private copy.
	h.pending[m.Code] = make(chan struct{})
	h.Unlock()
	err = save(r.Context(), room)
	h.Lock()
	close(h.pending[m.Code])
	delete(h.pending, m.Code)
	if err != nil {
		return nil, err
	}
	h.rooms[m.Code] = room
	if h.voices == nil {
		h.voices = map[string]*higRoom{}
	}
	h.voices[room.voiceID] = room
	if m.Kind == "leave" {
		s.hub.removeVoice(i.Player, room.voiceID)
	}
	if old != nil && old.Version != room.Version {
		s.pushHiganna(room, i.Player)
	}
	if m.Kind == "leave" {
		return struct{}{}, nil
	}
	data, err := json.Marshal(room.snapshot(seat))
	return json.RawMessage(data), err
}

func cloneHigRoom(old *higRoom) *higRoom {
	r := *old
	g := *old.Game
	g.Players = slices.Clone(g.Players)
	g.Pile = slices.Clone(g.Pile)
	g.Played = slices.Clone(g.Played)
	g.Order = slices.Clone(g.Order)
	g.Previous = slices.Clone(g.Previous)
	g.Hands = make([][]int, len(old.Hands))
	for i, h := range old.Hands {
		g.Hands[i] = slices.Clone(h)
	}
	r.Game = &g
	r.ids = slices.Clone(old.ids)
	return &r
}

// Called with the Higanna lock held. Voice seats stay aligned with the game.
func (r *higRoom) snapshot(seat int) any {
	return struct {
		higanna.Snapshot
		VoiceID    string
		VoiceSeats []string
	}{r.Snapshot(seat), r.voiceID, r.ids}
}
func (s *Server) closeHigRoom(code string, r *higRoom) {
	for _, id := range r.ids {
		if id != "" {
			s.hub.removeVoice(id, r.voiceID)
		}
	}
	delete(s.hig.voices, r.voiceID)
	delete(s.hig.rooms, code)
}
func (r *higRoom) voiceView(player string, now time.Time) (RoomView, bool) {
	if r.Phase == "waiting" || !now.Before(r.expires) || player == "" || !slices.Contains(r.ids, player) {
		return RoomView{}, false
	}
	room := RoomView{ID: r.voiceID}
	for _, id := range r.ids {
		if id != "" {
			room.Members = append(room.Members, MemberView{profile: profile{ID: id}})
		}
	}
	return room, true
}
