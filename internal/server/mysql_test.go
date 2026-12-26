package server

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/go-sql-driver/mysql"
	"github.com/gorilla/websocket"
	"omi/internal/game"
	"omi/internal/store"
)

type simulation struct {
	t       *testing.T
	db      *sql.DB
	app     *Server
	http    *httptest.Server
	origins []string
}

var simulatedIPs atomic.Uint32

func mysqlTest(t *testing.T, origins ...string) *simulation {
	t.Helper()
	dsn := os.Getenv("OMI_TEST_MYSQL_DSN")
	if dsn == "" {
		t.Skip("set OMI_TEST_MYSQL_DSN for a disposable MySQL 8 database (parseTime=true)")
	}
	database, err := mysql.ParseDSN(dsn)
	if err != nil || database.DBName == "" || strings.EqualFold(database.DBName, "omi_game") {
		t.Fatal("OMI_TEST_MYSQL_DSN must identify a disposable database other than omi_game")
	}
	db, err := sql.Open("mysql", dsn)
	if err != nil {
		t.Fatal("could not open the disposable MySQL database")
	}
	t.Cleanup(func() { db.Close() })
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	if err = store.Migrate(ctx, db); err != nil {
		t.Fatal(err)
	}
	x := &simulation{t: t, db: db, origins: origins}
	x.boot(t)
	t.Cleanup(x.stop)
	return x
}

func (s *simulation) boot(t *testing.T) {
	cfg := testConfig()
	cfg.Origins = s.origins
	cfg.TrustProxy = true
	cfg.Heartbeat = 5 * time.Second
	if t.Name() == "TestMySQLConcurrentRooms" && os.Getenv("OMI_LOAD_ROOMS") != "" {
		cfg.MaxConnections = 2048
		cfg.Heartbeat = time.Minute
		cfg.Turn = 2 * time.Minute
		s.db.SetMaxOpenConns(24)
		s.db.SetMaxIdleConns(24)
	}
	if t.Name() == "TestMySQLSocketLoad" {
		cfg.MaxConnections = 1024
		cfg.Heartbeat = time.Minute
	}
	s.app = New(cfg, s.db, slog.New(slog.NewJSONHandler(t.Output(), nil)))
	if err := s.app.Recover(context.Background()); err != nil {
		t.Fatal(err)
	}
	s.http = httptest.NewServer(s.app.Handler())
}
func (s *simulation) stop() {
	if s.http == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	_ = s.app.Shutdown(ctx)
	s.http.Close()
	s.http = nil
}

type simulatedPlayer struct {
	t        *testing.T
	s        *simulation
	ip       string
	auth     credentials
	ws       *websocket.Conn
	latest   GameView
	lastPlay time.Time
}

func (s *simulation) player(t *testing.T) *simulatedPlayer {
	t.Helper()
	n := simulatedIPs.Add(1)
	p := &simulatedPlayer{t: t, s: s, ip: fmt.Sprintf("10.%d.%d.%d", n>>16&255, n>>8&255, n&255)}
	p.http("POST", "/auth/guest", map[string]string{"display_name": "Client"}, 201, &p.auth)
	t.Cleanup(p.disconnect)
	return p
}

func (p *simulatedPlayer) request(method, path string, body any) (int, []byte, error) {
	var reader io.Reader
	if body != nil {
		payload, err := json.Marshal(body)
		if err != nil {
			return 0, nil, err
		}
		reader = bytes.NewReader(payload)
	}
	r, err := http.NewRequest(method, p.s.http.URL+"/api/v1"+path, reader)
	if err != nil {
		return 0, nil, err
	}
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("X-Real-IP", p.ip)
	if p.auth.Access != "" {
		r.Header.Set("Authorization", "Bearer "+p.auth.Access)
	}
	client := p.s.http.Client()
	res, err := client.Do(r)
	if err != nil {
		return 0, nil, err
	}
	defer res.Body.Close()
	raw, err := io.ReadAll(res.Body)
	return res.StatusCode, raw, err
}

func (p *simulatedPlayer) http(method, path string, body any, status int, out any) {
	p.t.Helper()
	actual, raw, err := p.request(method, path, body)
	if err != nil || actual != status {
		code, request := testHTTPError(raw)
		p.t.Fatalf("%s %s got %d want %d (code=%s request_id=%s transport_error=%T)", method, path, actual, status, code, request, err)
	}
	if out != nil {
		envelope := struct {
			Data json.RawMessage `json:"data"`
		}{}
		if err = json.Unmarshal(raw, &envelope); err != nil {
			p.t.Fatal(err)
		}
		if err = json.Unmarshal(envelope.Data, out); err != nil {
			p.t.Fatal(err)
		}
	}
}

func testHTTPError(raw []byte) (string, string) {
	var response struct {
		Error fault  `json:"error"`
		ID    string `json:"request_id"`
	}
	_ = json.Unmarshal(raw, &response)
	return response.Error.Code, response.ID
}

func (p *simulatedPlayer) connect() string {
	p.t.Helper()
	var ticket struct {
		Ticket string `json:"ticket"`
	}
	p.http("POST", "/ws/ticket", nil, 200, &ticket)
	conn, err := p.dial(ticket.Ticket)
	if err != nil {
		p.t.Fatal(err)
	}
	p.ws = conn
	p.wait(func(e event) bool { return e.Type == "connection.established" })
	p.wait(func(e event) bool { return e.Type == "connection.ready" })
	return ticket.Ticket
}

func (p *simulatedPlayer) dial(ticket string) (*websocket.Conn, error) {
	header := http.Header{"X-Real-Ip": []string{p.ip}}
	sock, res, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(p.s.http.URL, "http")+"/api/v1/ws?ticket="+ticket, header)
	if res != nil && err != nil {
		res.Body.Close()
	}
	return sock, err
}

func (p *simulatedPlayer) disconnect() {
	if p.ws != nil {
		p.ws.Close()
		p.ws = nil
	}
}

func (p *simulatedPlayer) wait(predicate func(event) bool) event {
	p.t.Helper()
	_ = p.ws.SetReadDeadline(time.Now().Add(8 * time.Second))
	for {
		_, raw, err := p.ws.ReadMessage()
		if err != nil {
			p.t.Fatal(err)
		}
		var e event
		if err = json.Unmarshal(raw, &e); err != nil {
			p.t.Fatal(err)
		}
		if e.Type == "game.state.snapshot" {
			data, _ := json.Marshal(e.Payload)
			if err = json.Unmarshal(data, &p.latest); err != nil {
				p.t.Fatal(err)
			}
		}
		if predicate(e) {
			return e
		}
	}
}

func (p *simulatedPlayer) action(req wsRequest, kind string) event {
	p.t.Helper()
	req.Protocol = 1
	if req.Request == "" {
		req.Request = uuid()
	}
	if err := p.ws.WriteJSON(req); err != nil {
		p.t.Fatal(err)
	}
	e := p.wait(func(e event) bool { return e.Request == req.Request && (e.Type == kind || e.Type == "error") })
	if e.Type != kind {
		p.t.Fatalf("%s got %s: %v", req.Type, e.Type, e.Payload)
	}
	return e
}

func (p *simulatedPlayer) snapshot(gameID string, version int64) {
	p.t.Helper()
	if p.latest.ID == gameID && p.latest.Version >= version {
		return
	}
	p.wait(func(e event) bool { return e.Type == "game.state.snapshot" && e.Game == gameID && e.Version >= version })
}

func (s *simulation) lobby(t *testing.T, raceJoin bool) ([4]*simulatedPlayer, RoomView) {
	t.Helper()
	var players [4]*simulatedPlayer
	players[0] = s.player(t)
	for i := 1; i < 4; i++ {
		players[i] = s.player(t)
	}
	for _, p := range players {
		p.connect()
	}
	var made struct {
		Room RoomView `json:"room"`
	}
	players[0].http("POST", "/rooms", map[string]any{"settings": map[string]any{"target_tokens": 5}}, 201, &made)
	room := made.Room
	path := "/rooms/" + room.ID
	body := map[string]string{"room_code": room.Code}
	extra := s.player(t)
	if raceJoin {
		candidates := []*simulatedPlayer{players[1], players[2], players[3], extra}
		statuses := make([]int, len(candidates))
		var group sync.WaitGroup
		for i, p := range candidates {
			group.Go(func() {
				status, _, err := p.request("POST", "/rooms/join", body)
				if err != nil {
					t.Error(err)
				}
				statuses[i] = status
			})
		}
		group.Wait()
		index := 1
		for i, status := range statuses {
			if status == 200 && index < 4 {
				players[index] = candidates[i]
				index++
			} else if status != 409 {
				t.Fatalf("unexpected concurrent join: %d", status)
			}
		}
		if index != 4 {
			t.Fatal(statuses)
		}
		for _, p := range players {
			if p.ws == nil {
				p.connect()
			}
		}
	} else {
		for _, p := range players[1:] {
			p.http("POST", "/rooms/join", body, 200, nil)
		}
		extra.http("POST", "/rooms/join", body, 409, nil)
	}
	extra.http("POST", "/rooms/join", map[string]string{"room_code": "bad"}, 400, nil)
	var seats []string
	for _, p := range players {
		seats = append(seats, p.auth.Player.ID)
	}
	players[1].http("POST", path+"/teams/shuffle", nil, 403, nil)
	players[0].http("POST", path+"/teams/assign", map[string]any{"seats": seats}, 200, nil)
	for _, p := range players {
		until := time.Now().Add(6 * time.Second)
		for {
			status, raw, err := p.request("POST", path+"/ready", map[string]bool{"ready": true})
			if err != nil {
				t.Fatal(err)
			}
			if status == 200 {
				break
			}
			if status != 409 || time.Now().After(until) {
				code, request := testHTTPError(raw)
				t.Fatalf("ready status %d: code=%s request_id=%s", status, code, request)
			}
			time.Sleep(10 * time.Millisecond)
		}
	}
	players[1].http("POST", path+"/start", nil, 403, nil)
	players[0].http("GET", path, nil, 200, &room)
	return players, room
}

func startMatch(players [4]*simulatedPlayer, r RoomView) receipt {
	var out receipt
	players[0].http("POST", "/rooms/"+r.ID+"/start", nil, 200, &out)
	for _, p := range players {
		p.snapshot(out.Game, out.Version)
	}
	return out
}

func playMatch(t *testing.T, players [4]*simulatedPlayer, gameID string, version int64, security bool) int {
	t.Helper()
	for steps := 0; steps < 1800; steps++ {
		for _, p := range players {
			p.snapshot(gameID, version)
		}
		view := players[0].latest
		if view.Public.Phase == game.MatchCompleted {
			return steps
		}
		turn := players[view.Public.Turn]
		if delay := time.Until(turn.lastPlay.Add(90 * time.Millisecond)); delay > 0 {
			time.Sleep(delay)
		}
		turn.lastPlay = time.Now()
		req := wsRequest{Game: gameID, Version: view.Version, Request: uuid()}
		if view.Public.Phase == game.SelectingTrump {
			req.Type = "game.trump.select"
			req.Payload = json.RawMessage(`{"suit":"H"}`)
		} else {
			req.Type = "game.card.play"
			options := turn.latest.Private.Legal
			if len(options) == 0 {
				t.Fatal("missing legal moves", turn.latest.Public)
			}
			req.Payload, _ = json.Marshal(cardBody{options[0]})
		}
		if security && steps == 1 {
			competing := req
			competing.Protocol = 1
			competing.Request = uuid()
			req.Protocol = 1
			if err := turn.ws.WriteJSON(req); err != nil {
				t.Fatal(err)
			}
			if err := turn.ws.WriteJSON(competing); err != nil {
				t.Fatal(err)
			}
			accepted := turn.wait(func(e event) bool { return e.Request == req.Request && (e.Type == "action.ack" || e.Type == "error") })
			stale := turn.wait(func(e event) bool {
				return e.Request == competing.Request && (e.Type == "action.ack" || e.Type == "error")
			})
			if accepted.Type != "action.ack" || stale.Type != "error" || stale.Payload.(map[string]any)["code"] != "stale_state" {
				t.Fatal(accepted, stale)
			}
			version = accepted.Version
			duplicate := turn.action(req, "action.ack")
			if duplicate.Version != version || duplicate.Payload.(map[string]any)["duplicate"] != true {
				t.Fatal("action processed twice", duplicate)
			}
		} else {
			ack := turn.action(req, "action.ack")
			version = ack.Version
		}
	}
	t.Fatal("match did not finish")
	return 0
}

func TestMySQLMultiplayerRecovery(t *testing.T) {
	s := mysqlTest(t)
	auth := s.player(t)
	old := auth.auth
	auth.http("POST", "/auth/refresh", refreshBody{old.Refresh}, 200, &auth.auth)
	if old.Player.ID != auth.auth.Player.ID {
		t.Fatal("refresh changed identity")
	}
	auth.http("POST", "/auth/refresh", refreshBody{old.Refresh}, 401, nil)
	auth.http("POST", "/auth/logout", nil, 200, nil)
	auth.http("GET", "/players/me", nil, 401, nil)
	p := s.player(t)
	ticket := p.connect()
	if sock, err := p.dial(ticket); err == nil {
		sock.Close()
		t.Fatal("ticket replay accepted")
	}
	if sock, err := p.dial("invalid"); err == nil {
		sock.Close()
		t.Fatal("invalid ticket accepted")
	}
	_ = p.ws.WriteMessage(websocket.TextMessage, []byte("{"))
	p.wait(func(e event) bool { return e.Type == "error" })
	if _, err := s.db.Exec("UPDATE sessions SET access_expires=UTC_TIMESTAMP(6)-INTERVAL 1 SECOND WHERE player_id=?", p.auth.Player.ID); err != nil {
		t.Fatal(err)
	}
	p.http("GET", "/players/me", nil, 401, nil)
	p.disconnect()
	players, room := s.lobby(t, true)
	started := startMatch(players, room)
	for i, a := range players {
		cards := map[game.Card]bool{}
		for _, c := range a.latest.Private.Hand {
			cards[c] = true
		}
		for j, b := range players {
			if i == j {
				continue
			}
			for _, c := range b.latest.Private.Hand {
				if cards[c] {
					t.Fatal("snapshot shares private cards")
				}
			}
		}
	}
	p = s.player(t)
	p.http("GET", "/games/"+started.Game+"/state", nil, 404, nil)
	p.http("GET", "/games/"+started.Game+"/history", nil, 404, nil)
	turn := players[players[0].latest.Public.Turn]
	pre := turn.latest
	turn.disconnect()
	waitHTTPPhase(t, players[0], started.Game, game.Paused)
	turn.connect()
	waitHTTPPhase(t, players[0], started.Game, game.SelectingTrump)
	turn.http("GET", "/games/"+started.Game+"/state", nil, 200, &turn.latest)
	if !equalCards(pre.Private.Hand, turn.latest.Private.Hand) {
		t.Fatal("reconnection changed initial hand")
	}
	selected := turn.action(wsRequest{Type: "game.trump.select", Game: started.Game, Version: turn.latest.Version, Payload: json.RawMessage(`{"suit":"H"}`)}, "action.ack")
	for _, p := range players {
		p.snapshot(started.Game, selected.Version)
	}
	pre = turn.latest
	s.stop()
	for _, p := range players {
		p.disconnect()
	}
	s.boot(t)
	// Reconnect the current turn first: the match can resume while the other
	// three seats are still offline. A PLAYING phase alone is not a barrier.
	turn.connect()
	waitHTTPPhase(t, players[0], started.Game, game.Playing, 1)
	for _, p := range players {
		if p != turn {
			p.connect()
		}
	}
	// connection.ready follows the durable presence update; use the latest committed version.
	// Wait for all four registrations and use that committed game version.
	state := waitHTTPPhase(t, players[0], started.Game, game.Playing, 4)
	var recovered GameView
	turn.http("GET", "/games/"+started.Game+"/state", nil, 200, &recovered)
	if !equalCards(pre.Private.Hand, recovered.Private.Hand) || pre.Public.Turn != recovered.Public.Turn || pre.Public.Trump != recovered.Public.Trump {
		t.Fatal("restart changed authoritative gameplay")
	}
	playMatch(t, players, started.Game, state.Version, true)
	var history struct {
		Events []event `json:"events"`
	}
	players[0].http("GET", "/games/"+started.Game+"/history", nil, 200, &history)
	if len(history.Events) < 32 {
		t.Fatal("missing durable history", len(history.Events))
	}
	var rematch receipt
	for _, p := range players {
		p.http("POST", "/games/"+started.Game+"/rematch", nil, 200, &rematch)
	}
	if rematch.Game == started.Game || rematch.Game == "" {
		t.Fatal(rematch)
	}
	for _, p := range players {
		p.snapshot(rematch.Game, 1)
	}
	if players[0].latest.Public.Scores != [2]int{} {
		t.Fatal("score carried to rematch")
	}
	players[0].http("GET", "/games/"+started.Game+"/history", nil, 200, nil)
}

func equalCards(a, b []game.Card) bool {
	if len(a) != len(b) {
		return false
	}
	for i, c := range a {
		if c != b[i] {
			return false
		}
	}
	return true
}

// Pass an optional connected-seat count when a phase alone does not establish
// that asynchronous WebSocket presence transactions have finished.
func waitHTTPPhase(t *testing.T, p *simulatedPlayer, id string, phase game.Phase, connected ...int) GameView {
	t.Helper()
	deadline := time.Now().Add(6 * time.Second)
	for {
		var state GameView
		p.http("GET", "/games/"+id+"/state", nil, 200, &state)
		count := 0
		for _, member := range state.Players {
			if member.Connected {
				count++
			}
		}
		if state.Public.Phase == phase && (len(connected) == 0 || count == connected[0]) {
			return state
		}
		if time.Now().After(deadline) {
			t.Fatalf("waited for phase=%s connected=%v, saw phase=%s connected=%d version=%d", phase, connected, state.Public.Phase, count, state.Version)
		}
		time.Sleep(20 * time.Millisecond)
	}
}

func TestMySQLTransactionRollback(t *testing.T) {
	s := mysqlTest(t)
	players, r := s.lobby(t, false)
	started := startMatch(players, r)
	turn := players[players[0].latest.Public.Turn]
	turn.action(wsRequest{Type: "game.trump.select", Game: started.Game, Version: started.Version, Payload: json.RawMessage(`{"suit":"H"}`)}, "action.ack")
	old := waitHTTPPhase(t, turn, started.Game, game.Playing)
	name := "test_fail_" + strings.ReplaceAll(uuid(), "-", "")
	if _, err := s.db.Exec(fmt.Sprintf(`CREATE TRIGGER %s BEFORE INSERT ON game_events FOR EACH ROW
  BEGIN IF NEW.game_id='%s' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='injected test failure'; END IF; END`, name, started.Game)); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = s.db.Exec("DROP TRIGGER IF EXISTS " + name) })
	payload, _ := json.Marshal(cardBody{old.Private.Legal[0]})
	request := wsRequest{Request: uuid(), Type: "game.card.play", Game: started.Game, Version: old.Version, Payload: payload}
	turn.action(request, "error")
	var current GameView
	turn.http("GET", "/games/"+started.Game+"/state", nil, 200, &current)
	if current.Version != old.Version || !equalCards(current.Private.Hand, old.Private.Hand) {
		t.Fatal("failed transaction changed match")
	}
	if _, err := s.db.Exec("DROP TRIGGER " + name); err != nil {
		t.Fatal(err)
	}
	if ack := turn.action(request, "action.ack"); ack.Version != old.Version+1 {
		t.Fatal(ack)
	}
}

func TestMySQLConcurrentRooms(t *testing.T) {
	s := mysqlTest(t)
	var before, after runtime.MemStats
	runtime.ReadMemStats(&before)
	start := time.Now()
	var actions atomic.Int64
	rooms := 12
	if size := os.Getenv("OMI_LOAD_ROOMS"); size != "" {
		switch size {
		case "50", "100", "250", "500":
			rooms, _ = strconv.Atoi(size)
		default:
			t.Fatal("unsupported room count")
		}
	}
	for i := range rooms {
		t.Run(fmt.Sprintf("room_%02d", i), func(t *testing.T) {
			t.Parallel()
			began := time.Now()
			players, room := s.lobby(t, false)
			match := startMatch(players, room)
			actions.Add(int64(playMatch(t, players, match.Game, match.Version, false)))
			t.Logf("room end-to-end elapsed=%s", time.Since(began))
		})
	}
	t.Cleanup(func() {
		runtime.ReadMemStats(&after)
		t.Logf("rooms=%d actions=%d wall=%s allocation_delta=%d heap_end=%d goroutines_end=%d",
			rooms, actions.Load(), time.Since(start), after.TotalAlloc-before.TotalAlloc, after.HeapAlloc, runtime.NumGoroutine())
	})
}

func TestMySQLBrowserGuestAndUpgrade(t *testing.T) {
	const devOrigin = "http://localhost:5173"
	s := mysqlTest(t, devOrigin)
	for _, origin := range []string{s.http.URL, devOrigin} {
		t.Run(origin, func(t *testing.T) {
			post := func(path, body, access string, status int, dst any) {
				t.Helper()
				req, err := http.NewRequest(http.MethodPost, s.http.URL+"/api/v1"+path, strings.NewReader(body))
				if err != nil {
					t.Fatal(err)
				}
				req.Header.Set("Content-Type", "application/json")
				req.Header.Set("Origin", origin)
				req.Header.Set("Referer", origin+"/")
				if access != "" {
					req.Header.Set("Authorization", "Bearer "+access)
				}
				res, err := s.http.Client().Do(req)
				if err != nil {
					t.Fatal(err)
				}
				defer res.Body.Close()
				if res.StatusCode != status || res.Header.Get("Access-Control-Allow-Origin") != origin {
					t.Fatalf("%s status = %d; want %d with matching origin", path, res.StatusCode, status)
				}
				if dst != nil {
					envelope := struct {
						Data any `json:"data"`
					}{Data: dst}
					if err := json.NewDecoder(res.Body).Decode(&envelope); err != nil {
						t.Fatalf("%s response could not be decoded", path)
					}
				}
			}

			var guest credentials
			post("/auth/guest", `{"display_name":"Browser origin test"}`, "", http.StatusCreated, &guest)
			defer post("/auth/logout", "", guest.Access, http.StatusOK, nil)
			post("/ws/ticket", "", "", http.StatusUnauthorized, nil)
			var ticket struct {
				Value string `json:"ticket"`
			}
			post("/ws/ticket", "", guest.Access, http.StatusOK, &ticket)
			if ticket.Value == "" {
				t.Fatal("expected a ticket")
			}
			endpoint := "ws" + strings.TrimPrefix(s.http.URL, "http") + "/api/v1/ws?ticket=" + ticket.Value
			upgrade := func(from string, status int) *websocket.Conn {
				t.Helper()
				conn, res, err := websocket.DefaultDialer.Dial(endpoint, http.Header{"Origin": {from}})
				if conn != nil && status != http.StatusSwitchingProtocols {
					conn.Close()
				}
				if err != nil && res != nil {
					res.Body.Close()
				}
				if res == nil || res.StatusCode != status || (err == nil) != (status == http.StatusSwitchingProtocols) {
					t.Fatalf("unexpected WebSocket response for origin %s (want HTTP %d)", from, status)
				}
				return conn
			}
			upgrade("https://untrusted.example", http.StatusForbidden)
			conn := upgrade(origin, http.StatusSwitchingProtocols)
			defer conn.Close()
			_ = conn.SetReadDeadline(time.Now().Add(5 * time.Second))
			var established event
			if err := conn.ReadJSON(&established); err != nil || established.Type != "connection.established" {
				t.Fatal("expected connection.established")
			}
			upgrade(origin, http.StatusUnauthorized)
		})
	}
}

// A join must not delete an existing member even for a moment. The trigger
// makes the former bulk DELETE fail deterministically without changing the
// production schema or relying on a particular InnoDB lock schedule.
func TestMySQLJoinPreservesExistingMembers(t *testing.T) {
	s := mysqlTest(t)
	host, joiner := s.player(t), s.player(t)
	var made struct {
		Room RoomView `json:"room"`
	}
	host.http("POST", "/rooms", nil, http.StatusCreated, &made)
	room := made.Room
	if len(room.Members) != 1 || room.Members[0].ID != host.auth.Player.ID {
		t.Fatal("created room should contain only the host")
	}
	// Capture the original seat before decoding another response. JSON decoding
	// can reuse a slice's backing array; after join, members are sorted by seat.
	hostSeat := room.Members[0].Seat
	trigger := "test_guard_" + strings.ReplaceAll(uuid(), "-", "")
	if _, err := s.db.Exec(fmt.Sprintf(`CREATE TRIGGER %s BEFORE DELETE ON room_members FOR EACH ROW
  BEGIN IF OLD.room_id='%s' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='unexpected member deletion'; END IF; END`, trigger, room.ID)); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = s.db.Exec("DROP TRIGGER IF EXISTS " + trigger) })

	var joined struct {
		Room RoomView `json:"room"`
	}
	joiner.http("POST", "/rooms/join", joinBody{Code: room.Code}, http.StatusOK, &joined)
	getSeat := func(player string) int {
		t.Helper()
		var seat int
		if err := s.db.QueryRow("SELECT seat_number FROM room_members WHERE room_id=? AND player_id=?", room.ID, player).Scan(&seat); err != nil {
			t.Fatal(err)
		}
		return seat
	}
	actualHostSeat := getSeat(host.auth.Player.ID)
	joinerSeat := getSeat(joiner.auth.Player.ID)
	if actualHostSeat != hostSeat || joinerSeat == hostSeat || len(joined.Room.Members) != 2 {
		t.Fatalf("join membership mismatch: original host seat=%d actual host seat=%d joiner seat=%d members=%d",
			hostSeat, actualHostSeat, joinerSeat, len(joined.Room.Members))
	}
	if _, err := s.db.Exec("DROP TRIGGER " + trigger); err != nil {
		t.Fatal(err)
	}

	for range 2 {
		s.player(t).http("POST", "/rooms/join", joinBody{Code: room.Code}, http.StatusOK, &made)
	}
	var reordered [4]string
	for _, member := range made.Room.Members {
		reordered[(member.Seat+1)%4] = member.ID
	}
	host.http("POST", "/rooms/"+room.ID+"/teams/assign", seatsBody{Seats: reordered[:]}, http.StatusOK, nil)
	host.http("GET", "/rooms/"+room.ID, nil, http.StatusOK, &made.Room)
	if len(made.Room.Members) != len(reordered) {
		t.Fatal("seat rotation lost a membership")
	}
	for _, member := range made.Room.Members {
		if reordered[member.Seat] != member.ID || member.Team != member.Seat%2 {
			t.Fatal("seat rotation did not preserve the requested teams")
		}
	}

	otherHost := s.player(t)
	otherHost.http("POST", "/rooms", nil, http.StatusCreated, &made)
	status, response, err := joiner.request("POST", "/rooms/join", joinBody{Code: made.Room.Code})
	code, _ := testHTTPError(response)
	if err != nil || status != http.StatusConflict || code != "already_in_room" {
		t.Fatalf("joining a second room returned status=%d code=%s error type=%T", status, code, err)
	}
}

type lockTimeoutLog chan struct{}

func (signal lockTimeoutLog) Write(data []byte) (int, error) {
	if bytes.Contains(data, []byte(`"mysql_error_number":1205`)) &&
		bytes.Contains(data, []byte(`"msg":"retrying room transaction"`)) {
		select {
		case signal <- struct{}{}:
		default:
		}
	}
	return len(data), nil
}

func TestMySQLRoomLockTimeoutRetriesJoin(t *testing.T) {
	s := mysqlTest(t)
	host, joiner := s.player(t), s.player(t)
	var made struct {
		Room RoomView `json:"room"`
	}
	host.http("POST", "/rooms", nil, http.StatusCreated, &made)
	room := made.Room

	// Use a separate database pool so only the retrying transactions see the
	// one-second test timeout. The lock holder uses the original pool.
	config, err := mysql.ParseDSN(os.Getenv("OMI_TEST_MYSQL_DSN"))
	if err != nil {
		t.Fatal("could not parse disposable MySQL DSN")
	}
	if config.Params == nil {
		config.Params = map[string]string{}
	}
	config.Params["innodb_lock_wait_timeout"] = "1"
	connector, err := mysql.NewConnector(config)
	if err != nil {
		t.Fatal("could not configure disposable MySQL connector")
	}
	db := sql.OpenDB(connector)
	t.Cleanup(func() { db.Close() })
	retrying := make(lockTimeoutLog, 1)
	app := New(s.app.cfg, db, slog.New(slog.NewJSONHandler(io.MultiWriter(t.Output(), retrying), nil)))

	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	holder, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer holder.Rollback()
	var locked string
	if err := holder.QueryRowContext(ctx, "SELECT id FROM rooms WHERE id=? FOR UPDATE", room.ID).Scan(&locked); err != nil {
		t.Fatal(err)
	}

	request := uuid()
	who := identity{Player: joiner.auth.Player.ID}
	cmd := command{Kind: "room.join", Code: room.Code}
	type joined struct {
		result receipt
		err    error
	}
	done := make(chan joined, 1)
	go func() {
		result, err := app.execute(ctx, who, cmd, request, "")
		done <- joined{result, err}
	}()
	select {
	case <-retrying:
	case got := <-done:
		t.Fatalf("join finished before MySQL reported a retryable timeout (error type %T)", got.err)
	case <-ctx.Done():
		t.Fatal("no MySQL lock timeout was reported")
	}
	if err := holder.Rollback(); err != nil {
		t.Fatal(err)
	}
	got := <-done
	if got.err != nil || got.result.RoomVersion != room.Version+1 || got.result.Duplicate {
		t.Fatalf("retry did not commit exactly one join (error type %T, version %d)", got.err, got.result.RoomVersion)
	}
	if duplicate, err := app.execute(ctx, who, cmd, request, ""); err != nil ||
		!duplicate.Duplicate || duplicate.RoomVersion != got.result.RoomVersion {
		t.Fatal("the successful retry did not preserve its action receipt")
	}
	var total int
	if err := s.db.QueryRowContext(ctx, "SELECT COUNT(*) FROM room_members WHERE room_id=?", room.ID).Scan(&total); err != nil || total != 2 {
		t.Fatal("the retry did not leave exactly two members")
	}
}

func TestMySQLDuoRoomBots(t *testing.T) {
	s := mysqlTest(t)
	host, friend, outsider := s.player(t), s.player(t), s.player(t)
	host.connect()
	friend.connect()
	var made struct {
		Room RoomView `json:"room"`
	}
	host.http("POST", "/rooms", map[string]any{"mode": "invalid"}, 400, nil)
	host.http("POST", "/rooms", map[string]any{"mode": "duo", "settings": map[string]any{"target_tokens": 5}}, 201, &made)
	lobby := made.Room
	if lobby.Mode != duoMode || len(lobby.Members) != 3 {
		t.Fatal("duo room must start with host and two bots")
	}
	var bots []string
	for _, m := range lobby.Members {
		if m.Bot {
			if !m.Connected || !m.Ready {
				t.Fatal("bot not ready")
			}
			bots = append(bots, m.ID)
		}
	}
	if len(bots) != 2 {
		t.Fatal("wrong bot count")
	}
	path := "/rooms/" + lobby.ID
	join := map[string]string{"room_code": lobby.Code}
	host.http("POST", path+"/start", nil, 409, nil)
	friend.http("POST", "/rooms/join", join, 200, nil)
	outsider.http("POST", "/rooms/join", join, 409, nil)
	host.http("POST", path+"/kick", map[string]string{"player_id": bots[0]}, 400, nil)

	// Exercise durable recovery before starting; virtual players have no sockets.
	host.disconnect()
	friend.disconnect()
	s.stop()
	s.boot(t)
	host.connect()
	friend.connect()
	host.http("GET", path, nil, 200, &lobby)
	if lobby.Mode != duoMode || len(lobby.Members) != 4 {
		t.Fatal("duo mode lost after restart")
	}
	host.http("POST", path+"/teams/assign", map[string]any{"seats": []string{host.auth.Player.ID, friend.auth.Player.ID, bots[0], bots[1]}}, 200, nil)
	for _, p := range []*simulatedPlayer{host, friend} {
		until := time.Now().Add(5 * time.Second)
		for {
			status, raw, err := p.request("POST", path+"/ready", map[string]bool{"ready": true})
			if err != nil {
				t.Fatal(err)
			}
			if status == 200 {
				break
			}
			if status != 409 || time.Now().After(until) {
				code, _ := testHTTPError(raw)
				t.Fatalf("ready failed: %d %s", status, code)
			}
			time.Sleep(10 * time.Millisecond)
		}
	}
	var started receipt
	host.http("POST", path+"/start", nil, 200, &started)
	version := started.Version
	humans := []*simulatedPlayer{host, friend}
	botActions := 0
	finished := false
	for step := 0; step < 1800; step++ {
		for _, p := range humans {
			p.snapshot(started.Game, version)
		}
		view := host.latest
		if view.Public.Phase == game.MatchCompleted {
			finished = true
			break
		}
		seat := view.Public.Turn
		if seat >= 2 {
			if view.TurnDeadline == nil {
				t.Fatal("bot has no durable action deadline")
			}
			if botActions == 0 {
				// First bot move uses the actual production ticker and DB worker.
				scheduledDeadline := *view.TurnDeadline
				ctx, cancel := context.WithCancel(context.Background())
				done := make(chan struct{})
				go func() { defer close(done); s.app.Run(ctx) }()
				version = view.Version + 1
				host.snapshot(started.Game, version)
				cancel()
				<-done
				t.Logf("bot move observed %s after its scheduled deadline", time.Since(scheduledDeadline))
			} else {
				// Accelerate subsequent clocks while using the identical locked
				// transaction/scheduler path. No test-only production API.
				result, err := s.app.change(context.Background(), lobby.ID, "room.sweep", "", "", nil, func(r *room, now time.Time) ([]game.Event, error) {
					r.Match.TurnDeadline = &now
					return s.app.processDue(r, now)
				})
				if err != nil || result.Version != view.Version+1 {
					t.Fatalf("bot move not committed: %v", err)
				}
				version = result.Version
			}
			botActions++
			continue
		}
		p := humans[seat]
		if delay := time.Until(p.lastPlay.Add(90 * time.Millisecond)); delay > 0 {
			time.Sleep(delay)
		}
		p.lastPlay = time.Now()
		req := wsRequest{Game: started.Game, Version: p.latest.Version, Request: uuid()}
		if p.latest.Public.Phase == game.SelectingTrump {
			req.Type = "game.trump.select"
			req.Payload = json.RawMessage(`{"suit":"H"}`)
		} else {
			if len(p.latest.Private.Legal) == 0 {
				t.Fatal("human has no legal options")
			}
			req.Type = "game.card.play"
			req.Payload, _ = json.Marshal(cardBody{p.latest.Private.Legal[0]})
		}
		version = p.action(req, "action.ack").Version
	}
	if !finished || botActions == 0 {
		t.Fatal("duo match failed to complete")
	}
	var result receipt
	host.http("POST", "/games/"+started.Game+"/rematch", nil, 200, &result)
	if result.Game != started.Game {
		t.Fatal("rematch started with only one human vote")
	}
	friend.http("POST", "/games/"+started.Game+"/rematch", nil, 200, &result)
	if result.Game == started.Game || result.Game == "" {
		t.Fatal("two human votes did not start rematch")
	}
	host.snapshot(result.Game, result.Version)
	if len(host.latest.Players) != 4 || !host.latest.Players[2].Bot || !host.latest.Players[3].Bot {
		t.Fatal("bot roster not preserved")
	}
}

func TestMySQLPlayerProfiles(t *testing.T) {
	s := mysqlTest(t)
	host, friend := s.player(t), s.player(t)
	host.connect()
	friend.connect()
	var made struct {
		Room RoomView `json:"room"`
	}
	host.http("POST", "/rooms", map[string]string{"mode": "duo"}, 201, &made)
	friend.http("POST", "/rooms/join", joinBody{Code: made.Room.Code}, 200, nil)
	path := "/rooms/" + made.Room.ID
	var before RoomView
	friend.http("GET", path, nil, 200, &before)
	var updated profile
	host.http("PATCH", "/players/me", map[string]string{"display_name": "Milan", "avatar_id": "portrait-08"}, 200, &updated)
	if updated.ID != host.auth.Player.ID || updated.Name != "Milan" || updated.Avatar != "portrait-08" {
		t.Fatalf("unexpected profile: %+v", updated)
	}
	e := friend.wait(func(e event) bool {
		return e.Type == "room.updated" && e.Room == made.Room.ID && e.RoomVersion > before.Version
	})
	var live RoomView
	data, _ := json.Marshal(e.Payload)
	if err := json.Unmarshal(data, &live); err != nil {
		t.Fatal(err)
	}
	check := func(room RoomView, name string) {
		t.Helper()
		for _, m := range room.Members {
			if m.ID == host.auth.Player.ID && m.Name == name && m.Avatar == "portrait-08" {
				return
			}
		}
		t.Fatal("room did not receive saved profile")
	}
	check(live, "Milan")
	host.http("PATCH", "/players/me", map[string]string{"display_name": "Bad", "avatar_id": "https://example.com/image"}, 400, nil)
	host.http("PATCH", "/players/me", map[string]string{"display_name": "Milan New"}, 200, &updated)
	if updated.Avatar != "portrait-08" {
		t.Fatal("name-only update lost avatar")
	}
	friend.http("GET", path, nil, 200, &live)
	check(live, "Milan New")
	host.http("GET", "/players/me", nil, 200, &updated)
	if updated.Name != "Milan New" || updated.Avatar != "portrait-08" {
		t.Fatal("persisted profile mismatch")
	}
	for _, p := range []*simulatedPlayer{host, friend} {
		p.http("POST", path+"/ready", map[string]bool{"ready": true}, 200, nil)
	}
	host.http("POST", path+"/start", nil, 200, nil)
	host.http("PATCH", "/players/me", map[string]string{"display_name": "During match", "avatar_id": "auto"}, 409, nil)
	host.http("POST", "/auth/refresh", map[string]string{"refresh_token": host.auth.Refresh}, 200, &host.auth)
	if host.auth.Player.Name != "Milan New" || host.auth.Player.Avatar != "portrait-08" {
		t.Fatal("refresh did not preserve profile")
	}
}

func TestMySQLVoluntaryLeave(t *testing.T) {
	s := mysqlTest(t)
	players, room := s.lobby(t, false)
	started := startMatch(players, room)
	seat := players[0].latest.Public.Turn
	departing := players[seat]
	other := players[(seat+1)%4]
	url := "/games/" + started.Game
	departing.http("POST", url+"/leave", nil, 200, nil)
	departing.http("GET", url+"/state", nil, 404, nil)
	var v GameView
	other.http("GET", url+"/state", nil, 200, &v)
	if v.Public.Phase != game.Paused || !v.Players[seat].Bot || v.RecoveryDeadline == nil {
		t.Fatal("replacement not persisted")
	}
	departing.http("POST", "/rooms", map[string]any{"settings": map[string]any{"target_tokens": 5}}, 201, nil)
}
