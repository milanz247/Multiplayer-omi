package server

import (
	"context"
	"encoding/json"
	"omi/internal/president"
	"time"
)

func (s *Server) savePresident(ctx context.Context, r *presidentRoom) error {
	start := time.Now()
	defer s.observeDatabase(start)
	state, err := json.Marshal(r.Game)
	if err != nil {
		return err
	}
	seats, err := json.Marshal(r.ids)
	if err != nil {
		return err
	}
	_, err = s.db.ExecContext(ctx, `INSERT INTO higanna_rooms(room_code,voice_id,game_json,seats_json,expires_at,bot_at)
 VALUES (?,?,?,?,?,?) AS incoming
 ON DUPLICATE KEY UPDATE game_json=incoming.game_json,seats_json=incoming.seats_json,expires_at=incoming.expires_at,bot_at=incoming.bot_at`, r.Code, r.voiceID, state, seats, r.expires, r.botAt)
	return err
}

func (s *Server) recoverPresident(ctx context.Context) error {
	h := &s.president
	h.Lock()
	defer h.Unlock()
	if _, err := s.db.ExecContext(ctx, "DELETE FROM higanna_rooms WHERE expires_at<=UTC_TIMESTAMP(6)"); err != nil {
		return err
	}
	rows, err := s.db.QueryContext(ctx, "SELECT voice_id,game_json,seats_json,expires_at,bot_at FROM higanna_rooms")
	if err != nil {
		return err
	}
	defer rows.Close()
	rooms := map[string]*presidentRoom{}
	voices := map[string]*presidentRoom{}
	for rows.Next() {
		r := &presidentRoom{Game: &president.Game{}}
		var state, seats []byte
		if err = rows.Scan(&r.voiceID, &state, &seats, &r.expires, &r.botAt); err != nil {
			return err
		}
		if err = json.Unmarshal(state, r.Game); err != nil {
			return err
		}
		// Old rule sets have incompatible cards. Let legacy rows expire.
		if r.Edition != 1 {
			continue
		}
		if err = json.Unmarshal(seats, &r.ids); err != nil {
			return err
		}
		rooms[r.Code] = r
		voices[r.voiceID] = r
	}
	if err = rows.Err(); err != nil {
		return err
	}
	h.rooms, h.voices = rooms, voices
	return nil
}

func (s *Server) prunePresident(ctx context.Context) error {
	h := &s.president
	h.Lock()
	defer h.Unlock()
	now := time.Now()
	if _, err := s.db.ExecContext(ctx, "DELETE FROM higanna_rooms WHERE expires_at<=?", now.UTC()); err != nil {
		return err
	}
	for code, r := range h.rooms {
		if h.pending[code] == nil && !now.Before(r.expires) {
			s.closePresidentRoom(code, r)
		}
	}
	return nil
}
