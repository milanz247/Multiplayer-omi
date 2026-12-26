package server

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

func uuid() string {
	var b [16]byte
	rand.Read(b[:])
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[:4], b[4:6], b[6:8], b[8:10], b[10:])
}

func token() string {
	return base64.RawURLEncoding.EncodeToString(randomBytes())
}

func randomBytes() []byte {
	b := make([]byte, 32)
	rand.Read(b)
	return b
}

func digest(value string) []byte {
	hash := sha256.Sum256([]byte(value))
	return hash[:]
}

func validToken(value string) bool {
	if len(value) != 43 {
		return false
	}
	_, err := base64.RawURLEncoding.Strict().DecodeString(value)
	return err == nil
}

type identity struct {
	Player, Session string
	Until           time.Time
}

type profile struct {
	ID     string `json:"player_id"`
	Name   string `json:"display_name"`
	Avatar string `json:"avatar_id,omitempty"`
}

type credentials struct {
	Player       profile   `json:"player"`
	Access       string    `json:"access_token"`
	Refresh      string    `json:"refresh_token"`
	AccessUntil  time.Time `json:"access_expires_at"`
	RefreshUntil time.Time `json:"refresh_expires_at"`
}

func normalizeName(input string) (string, error) {
	input = strings.TrimSpace(input)
	if count := utf8.RuneCountInString(input); count < 1 || count > 40 {
		return "", invalid("invalid_display_name")
	}
	for _, r := range input {
		if !unicode.IsPrint(r) || r == utf8.RuneError {
			return "", invalid("invalid_display_name")
		}
	}
	return input, nil
}

func (s *Server) newCredentials(player profile, now time.Time) credentials {
	return credentials{Player: player, Access: token(), Refresh: token(),
		AccessUntil: now.Add(s.cfg.AccessTTL), RefreshUntil: now.Add(s.cfg.RefreshTTL)}
}

func (s *Server) guest(ctx context.Context, input string) (credentials, error) {
	name, err := normalizeName(input)
	if err != nil {
		return credentials{}, err
	}
	tx, err := s.begin(ctx)
	if err != nil {
		return credentials{}, err
	}
	defer tx.Rollback()
	now := time.Now().UTC()
	out := s.newCredentials(profile{ID: uuid(), Name: name, Avatar: "auto"}, now)
	if _, err = tx.ExecContext(ctx, "INSERT INTO players (id,display_name,created_at,updated_at,last_seen_at) VALUES (?,?,?,?,?)", out.Player.ID, name, now, now, now); err != nil {
		return credentials{}, err
	}
	if _, err = tx.ExecContext(ctx, `INSERT INTO sessions
  (id,player_id,access_hash,refresh_hash,access_expires,expires_at,created_at)
  VALUES (?,?,?,?,?,?,?)`, uuid(), out.Player.ID, digest(out.Access), digest(out.Refresh), out.AccessUntil, out.RefreshUntil, now); err != nil {
		return credentials{}, err
	}
	return out, tx.Commit()
}

func (s *Server) refresh(ctx context.Context, refresh string) (credentials, error) {
	if !validToken(refresh) {
		return credentials{}, unauthorized
	}
	tx, err := s.begin(ctx)
	if err != nil {
		return credentials{}, err
	}
	defer tx.Rollback()
	var id string
	var p profile
	err = tx.QueryRowContext(ctx, `SELECT s.id,p.id,p.display_name,COALESCE(a.avatar_id,'auto') FROM sessions s JOIN players p ON p.id=s.player_id LEFT JOIN player_avatars a ON a.player_id=p.id
  WHERE s.refresh_hash=? AND s.revoked_at IS NULL AND s.expires_at>UTC_TIMESTAMP(6) FOR UPDATE`, digest(refresh)).Scan(&id, &p.ID, &p.Name, &p.Avatar)
	if err != nil {
		return credentials{}, authError(err)
	}
	out := s.newCredentials(p, time.Now().UTC())
	if _, err = tx.ExecContext(ctx, `UPDATE sessions SET access_hash=?,refresh_hash=?,access_expires=?,expires_at=? WHERE id=?`,
		digest(out.Access), digest(out.Refresh), out.AccessUntil, out.RefreshUntil, id); err != nil {
		return credentials{}, err
	}
	if _, err = tx.ExecContext(ctx, "UPDATE players SET last_seen_at=UTC_TIMESTAMP(6) WHERE id=?", p.ID); err != nil {
		return credentials{}, err
	}
	return out, tx.Commit()
}

func authError(err error) error {
	if errors.Is(err, sql.ErrNoRows) {
		return unauthorized
	}
	return err
}

func (s *Server) authenticate(ctx context.Context, value string) (identity, error) {
	if !validToken(value) {
		return identity{}, unauthorized
	}
	var i identity
	err := s.db.QueryRowContext(ctx, `SELECT id,player_id,access_expires FROM sessions
  WHERE access_hash=? AND revoked_at IS NULL AND access_expires>UTC_TIMESTAMP(6) AND expires_at>UTC_TIMESTAMP(6)`, digest(value)).
		Scan(&i.Session, &i.Player, &i.Until)
	return i, authError(err)
}

func (s *Server) logout(ctx context.Context, i identity) error {
	if _, err := s.db.ExecContext(ctx, "UPDATE sessions SET revoked_at=UTC_TIMESTAMP(6) WHERE id=?", i.Session); err != nil {
		return err
	}
	s.hub.revoke(i.Player, i.Session)
	return nil
}

func (s *Server) issueTicket(ctx context.Context, i identity) (map[string]any, error) {
	value := token()
	expires := time.Now().UTC().Add(30 * time.Second)
	if i.Until.Before(expires) {
		expires = i.Until
	}
	_, err := s.db.ExecContext(ctx, "INSERT INTO ws_tickets VALUES (?,?,?)", digest(value), i.Session, expires)
	return map[string]any{"ticket": value, "expires_at": expires}, err
}

func (s *Server) consumeTicket(ctx context.Context, value string) (identity, error) {
	if !validToken(value) {
		return identity{}, unauthorized
	}
	tx, err := s.begin(ctx)
	if err != nil {
		return identity{}, err
	}
	defer tx.Rollback()
	var i identity
	hash := digest(value)
	err = tx.QueryRowContext(ctx, `SELECT s.id,s.player_id,s.access_expires FROM ws_tickets t JOIN sessions s ON t.session_id=s.id
  WHERE t.token_hash=? AND t.expires_at>UTC_TIMESTAMP(6) AND s.revoked_at IS NULL
  AND s.access_expires>UTC_TIMESTAMP(6) AND s.expires_at>UTC_TIMESTAMP(6) FOR UPDATE`, hash).Scan(&i.Session, &i.Player, &i.Until)
	if err != nil {
		return identity{}, authError(err)
	}
	if _, err = tx.ExecContext(ctx, "DELETE FROM ws_tickets WHERE token_hash=?", hash); err != nil {
		return identity{}, err
	}
	return i, tx.Commit()
}

func (s *Server) activeSession(ctx context.Context, i identity) error {
	if !time.Now().Before(i.Until) {
		return unauthorized
	}
	var id string
	err := s.db.QueryRowContext(ctx, "SELECT id FROM sessions WHERE id=? AND player_id=? AND revoked_at IS NULL AND expires_at>UTC_TIMESTAMP(6)",
		i.Session, i.Player).Scan(&id)
	return authError(err)
}

func (s *Server) player(ctx context.Context, id string) (profile, error) {
	p := profile{ID: id}
	err := s.db.QueryRowContext(ctx, "SELECT p.display_name,COALESCE(a.avatar_id,'auto') FROM players p LEFT JOIN player_avatars a ON a.player_id=p.id WHERE p.id=?", id).Scan(&p.Name, &p.Avatar)
	return p, err
}

// Only bundled, predefined portraits are accepted; no remote image URLs or uploads.
func validAvatar(id string) bool {
	if id == "auto" {
		return true
	}
	if len(id) != len("portrait-01") || !strings.HasPrefix(id, "portrait-") {
		return false
	}
	return (id[9] == '0' && id[10] >= '1' && id[10] <= '9') ||
		(id[9] == '1' && id[10] >= '0' && id[10] <= '6')
}

func (s *Server) updatePlayer(ctx context.Context, id, name string, avatar *string, photo []byte) (profile, error) {
	name, err := normalizeName(name)
	if err != nil {
		return profile{}, err
	}
	if avatar != nil && !validAvatar(*avatar) {
		return profile{}, invalid("invalid_avatar")
	}
	if photo != nil {
		if avatar != nil { return profile{}, invalid("invalid_avatar") }
		photo, err = cleanPhoto(photo)
		if err != nil { return profile{}, err }
		key := "pic_" + token()[:12]
		avatar = &key
	}
	unlock := s.playerLocks.lock(id)
	defer unlock()
	roomID, err := s.currentID(ctx, id)
	if err != nil && !errors.Is(err, missing) {
		return profile{}, err
	}
	if roomID != "" {
		unlockRoom := s.roomLocks.lock(roomID)
		defer unlockRoom()
	}
	var out profile
	var changed *room
	err = s.roomTransaction(ctx, "profile.update", func(tx *sql.Tx) error {
		changed = nil
		var r *room
		if roomID != "" {
			var loadErr error
			r, loadErr = loadRoom(ctx, tx, roomID, true)
			if loadErr != nil {
				return loadErr
			}
			if r.index(id) >= 0 && r.Status == inProgress {
				return conflict("profile_locked_during_match")
			}
		}
		if _, err := tx.ExecContext(ctx, "UPDATE players SET display_name=?,updated_at=UTC_TIMESTAMP(6),last_seen_at=UTC_TIMESTAMP(6) WHERE id=?", name, id); err != nil {
			return err
		}
		if avatar != nil {
			if _, err := tx.ExecContext(ctx, "DELETE FROM player_photos WHERE player_id=?", id); err != nil {
				return err
			}
			if photo != nil {
				if _, err := tx.ExecContext(ctx, "INSERT INTO player_photos (player_id,photo_id,jpeg,updated_at) VALUES (?,?,?,UTC_TIMESTAMP(6))", id, *avatar, photo); err != nil {
					return err
				}
			}
			if _, err := tx.ExecContext(ctx, "INSERT INTO player_avatars (player_id,avatar_id) VALUES (?,?) ON DUPLICATE KEY UPDATE avatar_id=?", id, *avatar, *avatar); err != nil {
				return err
			}
		}
		out = profile{ID: id, Name: name}
		if avatar != nil {
			out.Avatar = *avatar
		} else if err := tx.QueryRowContext(ctx, "SELECT COALESCE(a.avatar_id,'auto') FROM players p LEFT JOIN player_avatars a ON a.player_id=p.id WHERE p.id=?", id).Scan(&out.Avatar); err != nil {
			return err
		}
		if r != nil {
			if index := r.index(id); index >= 0 {
				r.Members[index].profile = out
				r.Version++
				r.Updated = time.Now().UTC()
				if err := saveRoom(ctx, tx, r, false); err != nil {
					return err
				}
				changed = r
			}
		}
		return nil
	})
	if err == nil && changed != nil {
		s.publish(changed, nil, nil)
	}
	return out, err
}
