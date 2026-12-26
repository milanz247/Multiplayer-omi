package server

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
	"golang.org/x/time/rate"
	"omi/internal/game"
)

const maxWSMessage = 8192
const writeTimeout = 5 * time.Second

type peer struct {
	batch              bool
	lastGame, lastRoom string // used only by the socket reader
	id       string
	identity identity
	socket   *websocket.Conn
	out      chan event
	stop     chan event
	done     chan struct{}
	voiceRoom, voiceSession string // guarded by hub.mu
}

func (p *peer) end(notice event) {
	select {
	case p.stop <- notice:
	case <-p.done:
	default:
	}
}

func (p *peer) enqueue(e event) {
	select {
	case <-p.done:
	case p.out <- e:
	default:
		p.end(newEvent("error", map[string]string{"code": "slow_client"}))
	}
}

// Voice is best-effort. Reserve the majority of the queue for gameplay.
func (p *peer) enqueueVoice(e event) {
	if len(p.out) >= cap(p.out)/2 { return }
	select {
	case <-p.done:
	case p.out <- e:
	default:
	}
}

type hub struct {
	mu     sync.Mutex
	peers  map[string]*peer
	closed bool
	wg     sync.WaitGroup
}

func (h *hub) add(p *peer) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.closed {
		return false
	}
	if h.peers == nil {
		h.peers = make(map[string]*peer)
	}
	if old := h.peers[p.identity.Player]; old != nil {
		h.leaveVoiceLocked(old)
		old.end(newEvent("connection.replaced", struct{}{}))
	}
	h.peers[p.identity.Player] = p
	h.wg.Add(1)
	return true
}

func (h *hub) remove(p *peer) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.peers[p.identity.Player] == p {
		h.leaveVoiceLocked(p)
		delete(h.peers, p.identity.Player)
	}
}

func (h *hub) connection(player string) string {
	h.mu.Lock()
	defer h.mu.Unlock()
	if p := h.peers[player]; p != nil {
		return p.id
	}
	return ""
}

func (h *hub) count() int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return len(h.peers)
}

func (h *hub) send(player string, notice event) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if p := h.peers[player]; p != nil {
		p.enqueue(notice)
	}
}

func (h *hub) revoke(player, session string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if p := h.peers[player]; p != nil && p.identity.Session == session {
		p.end(newEvent("error", map[string]string{"code": "unauthorized"}))
	}
}

func (h *hub) shutdown(ctx context.Context) error {
	h.mu.Lock()
	h.closed = true
	for _, p := range h.peers {
		p.end(newEvent("connection.closing", struct{}{}))
	}
	h.mu.Unlock()
	done := make(chan struct{})
	go func() { h.wg.Wait(); close(done) }()
	select {
	case <-done:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (s *Server) publish(r *room, events []event, old []member) {
	view := r.view()
	for _, m := range r.Members {
		if m.Bot {
			continue
		}
		if r.Status == completed || r.Status == closed || r.Status == expired {
			s.hub.removeVoice(m.ID, r.ID)
		}
		for _, e := range events {
			s.hub.send(m.ID, e)
		}
		s.hub.send(m.ID, r.wrap(game.Event{Type: "room.updated", Payload: view}))
		if r.Match != nil {
			s.hub.send(m.ID, r.wrap(game.Event{Type: "game.state.snapshot", Payload: r.Match.view(r.ID, view.Members, m.Seat, s.cfg.Turn)}))
		}
	}
	for _, m := range old {
		if r.index(m.ID) >= 0 {
			continue
		}
		s.hub.removeVoice(m.ID, r.ID)
		reason := "membership_ended"
		if r.Status == closed || r.Status == expired {
			reason = string(r.Status)
		}
		s.hub.send(m.ID, r.wrap(game.Event{Type: "room.updated", Payload: map[string]any{"room_id": r.ID, "reason": reason}}))
	}
}

type wsRequest struct {
	Protocol int             `json:"protocol_version"`
	Type     string          `json:"type"`
	Request  string          `json:"request_id"`
	Room     string          `json:"room_id,omitempty"`
	Game     string          `json:"game_id,omitempty"`
	Version  int64           `json:"state_version,omitempty"`
	Payload  json.RawMessage `json:"payload"`
}

func (s *Server) websocket(w http.ResponseWriter, r *http.Request) {
	if !s.limits.allow("ws-upgrade:"+s.ip(r), 2, 16) {
		replyError(w, limited)
		return
	}
	select {
	case s.slots <- struct{}{}:
		defer func() { <-s.slots }()
	default:
		replyError(w, unavailable)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	var i identity
	var err error
	auth, tickets := r.Header.Get("Authorization"), r.URL.Query()["ticket"]
	switch {
	case auth != "" && len(tickets) == 0:
		i, err = s.authenticate(ctx, bearer(r))
	case auth == "" && len(tickets) == 1:
		i, err = s.consumeTicket(ctx, tickets[0])
	default:
		err = unauthorized
	}
	cancel()
	if err != nil {
		s.failHTTP(w, r, err)
		return
	}
	upgrader := websocket.Upgrader{
		CheckOrigin: s.originAllowed, HandshakeTimeout: writeTimeout, ReadBufferSize: 2048, WriteBufferSize: 2048,
		Error: func(w http.ResponseWriter, r *http.Request, status int, err error) {
			replyError(w, &fault{"websocket_upgrade_failed", status})
		},
	}
	conn, err := upgrader.Upgrade(w, r, w.Header().Clone())
	if err != nil {
		return
	}
	defer conn.Close()
	p := &peer{batch: r.URL.Query().Get("batch") == "1", id: uuid(), identity: i, socket: conn, out: make(chan event, 64), stop: make(chan event, 1), done: make(chan struct{})}
	p.enqueue(newEvent("connection.established", map[string]any{"connection_id": p.id, "player_id": i.Player,
		"access_expires_at": i.Until, "heartbeat_interval_ms": s.cfg.Heartbeat.Milliseconds()}))
	if !s.hub.add(p) {
		_ = conn.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.CloseGoingAway, "shutting_down"), time.Now().Add(writeTimeout))
		return
	}
	defer s.hub.wg.Done()
	writerDone := make(chan struct{})
	go func() { defer close(writerDone); s.writePeer(p) }()
	defer func() {
		close(p.done)
		_ = conn.Close()
		<-writerDone
		s.hub.remove(p)
		ctx, cancel := context.WithTimeout(context.Background(), 6*time.Second)
		defer cancel()
		if err := s.connectivity(ctx, i.Player, p.id, false); err != nil {
			s.report("disconnect", err)
		}
	}()
	ctx, cancel = context.WithTimeout(r.Context(), 6*time.Second)
	err = s.activeSession(ctx, i)
	if err == nil {
		err = s.connectivity(ctx, i.Player, p.id, true)
	}
	if err == nil {
		err = s.sendCurrent(ctx, p, "")
	}
	cancel()
	if err != nil {
		s.report("connect", err)
		p.end(newEvent("error", asFault(err)))
		<-writerDone
		return
	}
	s.readPeer(r.Context(), p, s.ip(r))
}

func (s *Server) writePeer(p *peer) {
	sock := p.socket
	defer sock.Close()
	ticker := time.NewTicker(s.cfg.Heartbeat)
	defer ticker.Stop()
	write := func(e any) error {
		if err := sock.SetWriteDeadline(time.Now().Add(writeTimeout)); err != nil {
			return err
		}
		return sock.WriteJSON(e)
	}
	finish := func(e event) {
		_ = write(e)
		_ = sock.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.CloseGoingAway, e.Type), time.Now().Add(writeTimeout))
	}
	for {
		select {
		case e := <-p.stop:
			finish(e)
			return
		default:
		}
		select {
		case <-p.done:
			return
		case e := <-p.stop:
			finish(e)
			return
		case e := <-p.out:
			if err := write(p.frame(e)); err != nil {
				return
			}
		case <-ticker.C:
			if err := sock.WriteControl(websocket.PingMessage, nil, time.Now().Add(writeTimeout)); err != nil {
				return
			}
		}
	}
}

// Drain only events already queued for this peer. Never wait to fill a frame.
func (p *peer) frame(first event) any {
	if !p.batch || len(p.out) == 0 {
		return first
	}
	n := min(len(p.out), 7)
	batch := make([]event, 1, n+1)
	batch[0] = first
	for range n {
		batch = append(batch, <-p.out)
	}
	return batch
}

func (s *Server) readPeer(ctx context.Context, p *peer, ip string) {
	sock := p.socket
	sock.SetReadLimit(maxWSMessage)
	extend := func() error {
		return sock.SetReadDeadline(minTime(time.Now().Add(3*s.cfg.Heartbeat), p.identity.Until))
	}
	if err := extend(); err != nil {
		return
	}
	sock.SetPongHandler(func(string) error { return extend() })
	limit := rate.NewLimiter(12, 24)
	for {
		kind, data, err := sock.ReadMessage()
		if err != nil {
			return
		}
		if !limit.Allow() || !s.limits.allow("ws-player:"+p.identity.Player, 12, 30) {
			p.end(newEvent("error", limited))
			_ = sock.SetReadDeadline(time.Now().Add(writeTimeout))
			_, _, _ = sock.ReadMessage()
			return
		}
		start := time.Now()
		requestCtx, cancel := context.WithTimeout(ctx, 6*time.Second)
		s.readCommand(requestCtx, p, ip, kind, data)
		cancel()
		s.metrics.wsCount.Add(1)
		s.metrics.wsNanos.Add(uint64(time.Since(start)))
	}
}

func minTime(a, b time.Time) time.Time {
	if b.Before(a) {
		return b
	}
	return a
}

func (s *Server) sendCurrent(ctx context.Context, p *peer, request string) error {
	r, err := s.roomState(ctx, p.identity.Player, "")
	if errors.Is(err, missing) {
		if request == "" {
			p.enqueue(newEvent("connection.ready", struct{}{}))
		}
		return nil
	}
	if err != nil {
		return err
	}
	room := r.view()
	e := newEvent("room.updated", room)
	e.Room, e.RoomVersion, e.Request = room.ID, room.Version, request
	p.enqueue(e)
	if r.Match != nil {
		state := r.Match.view(r.ID, room.Members, r.Members[r.index(p.identity.Player)].Seat, s.cfg.Turn)
		// Finished games retain historical seats even after lobby team changes.
		if r.Status == completed {
			state, err = s.gameView(ctx, p.identity.Player, room.GameID)
			if err != nil {
				return err
			}
		}
		snapshot := newEvent("game.state.snapshot", state)
		snapshot.Game, snapshot.Room, snapshot.Version, snapshot.Request = state.ID, state.RoomID, state.Version, request
		p.enqueue(snapshot)
	}
	if request == "" {
		ready := newEvent("connection.ready", struct{}{})
		ready.Room, ready.RoomVersion = room.ID, room.Version
		p.enqueue(ready)
	}
	return nil
}

func (s *Server) sendGame(ctx context.Context, p *peer, id, request string) {
	state, err := s.gameView(ctx, p.identity.Player, id)
	if err != nil {
		s.sendError(p, request, err)
		return
	}
	e := newEvent("game.state.snapshot", state)
	e.Game, e.Room, e.Version, e.Request = state.ID, state.RoomID, state.Version, request
	p.enqueue(e)
}

func (s *Server) sendError(p *peer, request string, err error) {
	s.report("websocket", err)
	e := newEvent("error", asFault(err))
	if requestPattern.MatchString(request) {
		e.Request = request
	}
	p.enqueue(e)
}

func (s *Server) readCommand(ctx context.Context, p *peer, ip string, kind int, data []byte) {
	var req wsRequest
	if kind != websocket.TextMessage || decode(data, &req) != nil {
		s.sendError(p, "", invalid("invalid_json"))
		return
	}
	if req.Protocol != 1 {
		s.sendError(p, req.Request, invalid("unsupported_protocol"))
		return
	}
	if !requestPattern.MatchString(req.Request) {
		s.sendError(p, "", invalid("invalid_request_id"))
		return
	}
	if err := s.activeSession(ctx, p.identity); err != nil {
		p.end(newEvent("error", asFault(err)))
		return
	}
	if s.hub.connection(p.identity.Player) != p.id {
		return
	}
	read := func(v any, optional bool) error {
		if optional && len(req.Payload) == 0 {
			return nil
		}
		return decode(req.Payload, v)
	}
	c := command{Kind: req.Type, Room: req.Room, Game: req.Game, Version: req.Version}
	switch req.Type {
	case "voice.join", "voice.leave", "voice.signal":
		s.voiceCommand(ctx, p, req)
		return
	case "ping":
		if err := read(&struct{}{}, true); err != nil {
			s.sendError(p, req.Request, err)
			return
		}
		pong := newEvent("pong", struct{}{})
		pong.Request = req.Request
		p.enqueue(pong)
		return
	case "game.state.request":
		if err := read(&struct{}{}, true); err != nil {
			s.sendError(p, req.Request, err)
			return
		}
		if !idPattern.MatchString(req.Game) {
			s.sendError(p, req.Request, invalid("invalid_game_id"))
			return
		}
		s.sendGame(ctx, p, req.Game, req.Request)
		return
	case "game.reconnect":
		s.metrics.reconnects.Add(1)
		if req.Game == "" {
			if err := read(&struct{}{}, true); err != nil {
				s.sendError(p, req.Request, err)
				return
			}
			if err := s.sendCurrent(ctx, p, req.Request); err != nil {
				s.sendError(p, req.Request, err)
			}
			return
		}
	case "room.join", "room.leave", "room.ready", "room.start", "room.team.assign", "room.team.shuffle",
		"game.trump.select", "game.card.play", "game.rematch.request", "game.rematch.accept":
	default:
		s.sendError(p, req.Request, invalid("unknown_action"))
		return
	}
	if strings.HasPrefix(req.Type, "game.") {
		if !idPattern.MatchString(req.Game) || req.Room != "" {
			s.sendError(p, req.Request, invalid("invalid_game_id"))
			return
		}
	} else if req.Game != "" || (req.Type == "room.join" && req.Room != "") {
		s.sendError(p, req.Request, invalid("invalid_room_id"))
		return
	}
	if req.Type == "room.join" && !s.allowJoin(ip, p.identity.Player) {
		s.sendError(p, req.Request, limited)
		return
	}
	if err := commandPayload(&c, read); err != nil {
		s.sendError(p, req.Request, err)
		return
	}
	start := time.Now()
	if c.Game != "" && c.Game == p.lastGame {
		c.knownRoom = p.lastRoom
	}
	result, err := s.execute(ctx, p.identity, c, req.Request, p.id)
	if err == nil && result.Game != "" && result.Room != "" {
		p.lastGame, p.lastRoom = result.Game, result.Room
	}
	s.observeAction(start, err)
	if err != nil {
		s.sendError(p, req.Request, err)
		if asFault(err).Code == "stale_state" || asFault(err).Code == "deadline_elapsed" {
			s.sendGame(ctx, p, req.Game, req.Request)
		}
		return
	}
	ack := newEvent("action.ack", result)
	ack.Request, ack.Room, ack.Game, ack.RoomVersion, ack.Version = req.Request, result.Room, result.Game, result.RoomVersion, result.Version
	p.enqueue(ack)
	if req.Type == "game.reconnect" {
		s.sendGame(ctx, p, req.Game, req.Request)
	}
	if req.Type == "room.join" {
		if view, err := s.roomView(ctx, p.identity.Player, result.Room); err == nil {
			snapshot := newEvent("room.updated", view)
			snapshot.Room, snapshot.RoomVersion, snapshot.Request = view.ID, view.Version, req.Request
			p.enqueue(snapshot)
		}
	}
}
