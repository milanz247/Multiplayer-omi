package server

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"omi/internal/game"
)

var (
	idPattern      = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)
	codePattern    = regexp.MustCompile(`^[0-9]{6}$`)
	requestPattern = regexp.MustCompile(`^[A-Za-z0-9._-]{1,64}$`)
)

type identityKey struct{}
type requestKey struct{}

func (s *Server) Handler() http.Handler {
	r := chi.NewRouter()
	r.Use(s.httpPolicy)
	r.NotFound(func(w http.ResponseWriter, r *http.Request) { replyError(w, missing) })
	r.MethodNotAllowed(func(w http.ResponseWriter, r *http.Request) { replyError(w, &fault{"method_not_allowed", 405}) })
	r.Get("/health/live", func(w http.ResponseWriter, r *http.Request) { reply(w, 200, map[string]string{"status": "live"}) })
	r.Get("/health/ready", func(w http.ResponseWriter, r *http.Request) {
		if err := s.ping(r.Context()); err != nil {
			s.report("readiness", err)
			replyError(w, unavailable)
			return
		}
		reply(w, 200, map[string]string{"status": "ready"})
	})
	r.Get("/metrics", s.operational)
	r.Route("/api/v1", func(r chi.Router) {
		r.Post("/auth/guest", s.authGuest)
		r.Post("/auth/refresh", s.authRefresh)
		r.Get("/ws", s.websocket)
		r.Group(func(r chi.Router) {
			r.Use(s.authHTTP)
			r.Post("/president", s.respond(s.presidentMove))
			r.Post("/club", s.respond(s.club))
			r.Post("/social", s.respond(s.social))
			r.Post("/auth/logout", s.respond(func(r *http.Request, i identity) (any, error) { return struct{}{}, s.logout(r.Context(), i) }))
			r.Get("/players/photos/{key}", s.respond(s.photo))
			r.Get("/players/me", s.respond(func(r *http.Request, i identity) (any, error) { return s.player(r.Context(), i.Player) }))
			r.Patch("/players/me", s.respond(func(r *http.Request, i identity) (any, error) {
				var body profileBody
				if err := readBody(r, &body, false); err != nil {
					return nil, err
				}
				if body.Photo != nil && !s.limits.allow("photo:"+i.Player, 0.2, 4) {
					return nil, limited
				}
				return s.updatePlayer(r.Context(), i.Player, body.Name, body.Avatar, body.Photo)
			}))
			r.Post("/ws/ticket", s.respond(func(r *http.Request, i identity) (any, error) {
				if !s.limits.allow("ticket:"+i.Player, 1, 10) {
					return nil, limited
				}
				return s.issueTicket(r.Context(), i)
			}))
			r.Post("/rooms", s.actionHTTP("room.create"))
			r.Post("/rooms/join", s.actionHTTP("room.join"))
			r.Get("/rooms/current", s.respond(func(r *http.Request, i identity) (any, error) { return s.roomView(r.Context(), i.Player, "") }))
			r.Route("/rooms/{roomId}", func(r chi.Router) {
				r.Get("/", s.respond(func(r *http.Request, i identity) (any, error) {
					return s.roomView(r.Context(), i.Player, chi.URLParam(r, "roomId"))
				}))
				r.Patch("/", s.actionHTTP("room.settings"))
				r.Delete("/", s.actionHTTP("room.close"))
				r.Post("/leave", s.actionHTTP("room.leave"))
				r.Post("/ready", s.actionHTTP("room.ready"))
				r.Post("/start", s.actionHTTP("room.start"))
				r.Post("/teams/assign", s.actionHTTP("room.team.assign"))
				r.Post("/teams/shuffle", s.actionHTTP("room.team.shuffle"))
				r.Post("/kick", s.actionHTTP("room.kick"))
			})
			r.Route("/games/{gameId}", func(r chi.Router) {
				r.Get("/", s.respond(s.stateHTTP))
				r.Get("/state", s.respond(s.stateHTTP))
				r.Get("/history", s.respond(s.historyHTTP))
				r.Post("/rematch", s.actionHTTP("game.rematch"))
				r.Post("/leave", s.actionHTTP("game.leave"))
			})
		})
	})
	return r
}

func (s *Server) originAllowed(r *http.Request) bool {
	values := r.Header.Values("Origin")
	switch len(values) {
	case 0:
		return true
	case 1:
		if slices.Contains(s.cfg.Origins, values[0]) {
			return true
		}
	default:
		return false
	}
	// Vite preserves the browser authority. Limit implicit same-origin
	// access to loopback names so an arbitrary public Host cannot authorize
	// itself. Public deployment origins use the configured allowlist.
	authority := url.URL{Host: r.Host}
	switch strings.ToLower(authority.Hostname()) {
	case "localhost", "127.0.0.1", "::1":
	default:
		return false
	}
	scheme := "http"
	if r.TLS != nil {
		scheme = "https"
	}
	return strings.EqualFold(values[0], scheme+"://"+r.Host)
}

func (s *Server) httpPolicy(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requestID := uuid()
		start := time.Now()
		defer writeLog(s.log, requestID, r.Method, start)
		w.Header().Set("X-Request-ID", requestID)
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Add("Vary", "Origin")
		if !s.originAllowed(r) {
			s.log.Debug("browser origin rejected", "request_id", requestID)
			replyError(w, originNotAllowed)
			return
		}
		if origin := r.Header.Get("Origin"); origin != "" {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type, Idempotency-Key")
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS")
			w.Header().Set("Access-Control-Expose-Headers", "X-Request-ID")
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if !s.limits.allow("http:"+s.ip(r), 30, 100) {
			replyError(w, limited)
			return
		}
		ctx := context.WithValue(r.Context(), requestKey{}, requestID)
		if r.URL.Path != "/api/v1/ws" {
			var cancel context.CancelFunc
			ctx, cancel = context.WithTimeout(ctx, 8*time.Second)
			defer cancel()
		}
		if r.Body != nil {
			limit := int64(8192)
			if r.Method == http.MethodPatch && r.URL.Path == "/api/v1/players/me" {
				limit = 84 * 1024
			}
			r.Body = http.MaxBytesReader(w, r.Body, limit)
		}
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

func bearer(r *http.Request) string {
	headers := r.Header.Values("Authorization")
	if len(headers) != 1 {
		return ""
	}
	scheme, value, ok := strings.Cut(headers[0], " ")
	if !ok || !strings.EqualFold(scheme, "bearer") {
		return ""
	}
	return value
}

func (s *Server) authHTTP(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		i, err := s.authenticate(r.Context(), bearer(r))
		if err != nil {
			s.failHTTP(w, r, err)
			return
		}
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), identityKey{}, i)))
	})
}

func reply(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{"data": data})
}

func replyError(w http.ResponseWriter, err error) {
	f := asFault(err)
	if f.Status == 401 {
		w.Header().Set("WWW-Authenticate", "Bearer")
	}
	if f.Status == 429 {
		w.Header().Set("Retry-After", "1")
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(f.Status)
	_ = json.NewEncoder(w).Encode(map[string]any{"error": f, "request_id": w.Header().Get("X-Request-ID")})
}

func (s *Server) failHTTP(w http.ResponseWriter, r *http.Request, err error) {
	s.report("http", err, "route", chi.RouteContext(r.Context()).RoutePattern(), "request_id", r.Context().Value(requestKey{}))
	switch f := asFault(err); f.Status {
	case 401, 403, 429:
		s.log.Debug("request rejected", "request_id", r.Context().Value(requestKey{}), "code", f.Code)
	}
	replyError(w, err)
}

func decode(data []byte, dest any) error {
	trimmed := bytes.TrimSpace(data)
	if len(trimmed) == 0 || trimmed[0] != '{' || !utf8.Valid(trimmed) {
		return invalid("invalid_json")
	}
	keys := json.NewDecoder(bytes.NewReader(trimmed))
	keys.UseNumber()
	if !uniqueJSONKeys(keys, 0) {
		return invalid("invalid_json")
	}
	decoder := json.NewDecoder(bytes.NewReader(trimmed))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(dest); err != nil {
		return invalid("invalid_json")
	}
	if err := decoder.Decode(new(any)); err != io.EOF {
		return invalid("invalid_json")
	}
	return nil
}

// Reject duplicate fields, including the case-insensitive aliases accepted by
// encoding/json, and keep validation stack depth independent of payload size.
func uniqueJSONKeys(decoder *json.Decoder, depth int) bool {
	if depth > 16 {
		return false
	}
	token, err := decoder.Token()
	if err != nil {
		return false
	}
	delimiter, compound := token.(json.Delim)
	if !compound {
		return true
	}
	var seen map[string]struct{}
	if delimiter == '{' {
		seen = make(map[string]struct{})
	} else if delimiter != '[' {
		return false
	}
	for decoder.More() {
		if seen != nil {
			token, err := decoder.Token()
			key, ok := token.(string)
			if err != nil || !ok {
				return false
			}
			key = strings.ToLower(key)
			if _, exists := seen[key]; exists {
				return false
			}
			seen[key] = struct{}{}
		}
		if !uniqueJSONKeys(decoder, depth+1) {
			return false
		}
	}
	_, err = decoder.Token()
	return err == nil
}

func readBody(r *http.Request, dest any, optional bool) error {
	data, err := io.ReadAll(r.Body)
	if err != nil {
		var large *http.MaxBytesError
		if errors.As(err, &large) {
			return &fault{"payload_too_large", 413}
		}
		return invalid("invalid_json")
	}
	if optional && len(data) == 0 {
		return nil
	}
	media, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || media != "application/json" {
		return &fault{"unsupported_media_type", 415}
	}
	return decode(data, dest)
}

type nameBody struct {
	Name string `json:"display_name"`
}
type profileBody struct {
	Photo []byte `json:"photo,omitempty"`
	Name   string  `json:"display_name"`
	Avatar *string `json:"avatar_id,omitempty"`
}
type refreshBody struct {
	Token string `json:"refresh_token"`
}
type joinBody struct {
	Code string `json:"room_code"`
}
type settingsBody struct {
	Mode     string         `json:"mode,omitempty"`
	Settings *game.Settings `json:"settings"`
}
type readyBody struct {
	Ready *bool `json:"ready"`
}
type seatsBody struct {
	Seats []string `json:"seats"`
}
type kickBody struct {
	Player string `json:"player_id"`
}
type suitBody struct {
	Suit string `json:"suit"`
}
type cardBody struct {
	Card game.Card `json:"card_id"`
}

func (s *Server) authGuest(w http.ResponseWriter, r *http.Request) {
	if !s.limits.allow("guest:"+s.ip(r), 0.2, 10) {
		replyError(w, limited)
		return
	}
	var in nameBody
	if err := readBody(r, &in, false); err != nil {
		replyError(w, err)
		return
	}
	out, err := s.guest(r.Context(), in.Name)
	if err != nil {
		s.failHTTP(w, r, err)
		return
	}
	reply(w, 201, out)
}

func (s *Server) authRefresh(w http.ResponseWriter, r *http.Request) {
	if !s.limits.allow("refresh:"+s.ip(r), 1, 20) {
		replyError(w, limited)
		return
	}
	var in refreshBody
	if err := readBody(r, &in, false); err != nil {
		replyError(w, err)
		return
	}
	out, err := s.refresh(r.Context(), in.Token)
	if err != nil {
		s.failHTTP(w, r, err)
		return
	}
	reply(w, 200, out)
}

func (s *Server) respond(fn func(*http.Request, identity) (any, error)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		result, err := fn(r, r.Context().Value(identityKey{}).(identity))
		if err != nil {
			s.failHTTP(w, r, err)
			return
		}
		reply(w, 200, result)
	}
}

func commandPayload(c *command, read func(any, bool) error) error {
	switch c.Kind {
	case "room.create", "room.settings":
		var in settingsBody
		if err := read(&in, c.Kind == "room.create"); err != nil {
			return err
		}
		c.Settings = in.Settings
		if c.Kind == "room.create" {
			c.Mode = in.Mode
		} else if in.Mode != "" {
			return invalid("room_mode_immutable")
		}
		if c.Kind == "room.settings" && c.Settings == nil {
			return invalid("settings_required")
		}
	case "room.join":
		var in joinBody
		if err := read(&in, false); err != nil {
			return err
		}
		c.Code = in.Code
	case "room.ready":
		var in readyBody
		if err := read(&in, false); err != nil {
			return err
		}
		c.Ready = in.Ready
	case "room.kick":
		var in kickBody
		if err := read(&in, false); err != nil {
			return err
		}
		c.Player = in.Player
	case "room.team.assign":
		var in seatsBody
		if err := read(&in, false); err != nil {
			return err
		}
		c.Seats = in.Seats
	case "game.trump.select":
		var in suitBody
		if err := read(&in, false); err != nil {
			return err
		}
		c.Suit = in.Suit
	case "game.card.play":
		var in cardBody
		if err := read(&in, false); err != nil {
			return err
		}
		c.Card = in.Card
	default:
		return read(&struct{}{}, true)
	}
	return nil
}

func (s *Server) allowJoin(ip, player string) bool {
	return s.limits.allow("join-ip:"+ip, 0.5, 12) && s.limits.allow("join-player:"+player, 0.2, 6)
}

func (s *Server) actionHTTP(kind string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		i := r.Context().Value(identityKey{}).(identity)
		if kind == "room.join" && !s.allowJoin(s.ip(r), i.Player) {
			replyError(w, limited)
			return
		}
		c := command{Kind: kind, Room: chi.URLParam(r, "roomId"), Game: chi.URLParam(r, "gameId")}
		if c.Game != "" && !idPattern.MatchString(c.Game) {
			replyError(w, invalid("invalid_game_id"))
			return
		}
		if err := commandPayload(&c, func(v any, optional bool) error { return readBody(r, v, optional) }); err != nil {
			replyError(w, err)
			return
		}
		req := r.Header.Get("Idempotency-Key")
		if req != "" && !requestPattern.MatchString(req) {
			replyError(w, invalid("invalid_request_id"))
			return
		}
		start := time.Now()
		out, err := s.execute(r.Context(), i, c, req, "")
		s.observeAction(start, err)
		if err != nil {
			s.failHTTP(w, r, err)
			return
		}
		if kind == "room.create" || kind == "room.join" {
			view, err := s.roomView(r.Context(), i.Player, out.Room)
			if err != nil {
				// An idempotent retry still acknowledges the original commit if the
				// player has subsequently left the lobby.
				if !out.Duplicate || !errors.Is(err, missing) {
					s.failHTTP(w, r, err)
					return
				}
				reply(w, 200, map[string]any{"action": out})
				return
			}
			status := 200
			if kind == "room.create" && !out.Duplicate {
				status = 201
			}
			reply(w, status, map[string]any{"action": out, "room": view})
			return
		}
		reply(w, 200, out)
	}
}

func (s *Server) stateHTTP(r *http.Request, i identity) (any, error) {
	id := chi.URLParam(r, "gameId")
	if !idPattern.MatchString(id) {
		return nil, invalid("invalid_game_id")
	}
	return s.gameView(r.Context(), i.Player, id)
}

func (s *Server) historyHTTP(r *http.Request, i identity) (any, error) {
	id := chi.URLParam(r, "gameId")
	if !idPattern.MatchString(id) {
		return nil, invalid("invalid_game_id")
	}
	var since int64
	if value := r.URL.Query().Get("since_version"); value != "" {
		n, err := strconv.ParseInt(value, 10, 64)
		if err != nil || n < 0 {
			return nil, invalid("invalid_cursor")
		}
		since = n
	}
	view, err := s.gameView(r.Context(), i.Player, id)
	if err != nil {
		return nil, err
	}
	until := min(view.Version, min(since, view.Version)+100)
	rows, err := s.db.QueryContext(r.Context(), `SELECT id,state_version,event_type,event_payload,created_at FROM game_events
  WHERE game_id=? AND state_version>? AND state_version<=? ORDER BY state_version,event_order`, id, since, until)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	events := []event{}
	for rows.Next() {
		e := event{Protocol: 1, Game: id, Room: view.RoomID}
		var payload []byte
		if err = rows.Scan(&e.ID, &e.Version, &e.Type, &payload, &e.At); err != nil {
			return nil, err
		}
		e.Payload = json.RawMessage(payload)
		events = append(events, e)
	}
	if err = rows.Err(); err != nil {
		return nil, err
	}
	return map[string]any{"events": events, "next_since_version": until, "has_more": until < view.Version}, nil
}
