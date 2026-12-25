package server

import (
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
}
type higRooms struct {
	sync.Mutex
	rooms  map[string]*higRoom
	voices map[string]*higRoom
}

func (s *Server) higMove(r *http.Request, i identity) (any, error) {
	var m struct {
		higanna.Move
		Code       string
		Size, Bots int
	}
	if err := readBody(r, &m, false); err != nil {
		return nil, err
	}
	var name string
	if m.Kind == "create" || m.Kind == "join" {
		if !s.allowJoin(s.ip(r), i.Player) {
			return nil, limited
		}
		user, err := s.player(r.Context(), i.Player)
		if err != nil {
			return nil, err
		}
		name = user.Name
	}
	h := &s.hig
	h.Lock()
	defer h.Unlock()
	if h.rooms == nil {
		h.rooms = map[string]*higRoom{}
		h.voices = map[string]*higRoom{}
	}
	now := time.Now()
	if m.Kind == "create" {
		for code, room := range h.rooms {
			if now.After(room.expires) {
				s.closeHigRoom(code, room)
			}
		}
		if len(h.rooms) >= 2048 {
			return nil, limited
		}
		g := higanna.New(name, m.Size, m.Bots)
		if g == nil || m.Bots >= m.Size-1 {
			return nil, invalid("room_size")
		}
		for {
			v, _ := rand.Int(rand.Reader, big.NewInt(1000000))
			g.Code = fmt.Sprintf("%06d", v)
			if h.rooms[g.Code] == nil {
				break
			}
		}
		m.Code = g.Code
		h.rooms[g.Code] = &higRoom{voiceID: uuid(), Game: g, ids: []string{i.Player}, expires: now.Add(time.Hour)}
		h.voices[h.rooms[g.Code].voiceID] = h.rooms[g.Code]
	}
	room := h.rooms[m.Code]
	if room == nil || now.After(room.expires) {
		return nil, missing
	}
	// Notify other seats on changes only. Snapshot slices alias mutable
	// hands, so serialize each private view before releasing the lock.
	before := room.Version
	defer func() {
		if before == room.Version {
			return
		}
		for j, id := range room.ids {
			if id == "" || id == i.Player {
				continue
			}
			data, err := json.Marshal(room.snapshot(j))
			if err == nil {
				s.hub.send(id, newEvent("higanna.snapshot", json.RawMessage(data)))
			}
		}
	}()
	seat := slices.Index(room.ids, i.Player)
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
		room.Version++
	}
	switch m.Kind {
	case "leave":
		if seat == 0 {
			s.closeHigRoom(m.Code, room)
		} else if room.Phase == "waiting" {
			room.ids = slices.Delete(room.ids, seat, seat+1)
			copy(room.Players[seat:], room.Players[seat+1:len(room.ids)+1])
			room.Players[len(room.ids)] = higanna.Player{}
			room.Version++
		} else {
			s.hub.removeVoice(i.Player, room.voiceID)
			room.ids[seat] = ""
			room.Players[seat].Bot = true
			room.Version++
		}
		return struct{}{}, nil
	case "join", "create":
	case "poll":
		if now.After(room.botAt) && room.Bot() {
			room.botAt = now.Add(750 * time.Millisecond)
		}
	default:
		if room.Version != m.Version {
			return nil, conflict("stale_state")
		}
		if !room.Apply(seat, m.Move) {
			return nil, invalid("illegal_move")
		}
		room.botAt = now.Add(750 * time.Millisecond)
	}
	room.expires = now.Add(time.Hour)
	// Marshal under the room lock so that a subsequent action cannot mutate this view.
	data, err := json.Marshal(room.snapshot(seat))
	return json.RawMessage(data), err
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
