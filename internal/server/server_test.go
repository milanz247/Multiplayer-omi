package server

import (
	"bytes"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"

	"omi/internal/config"
	"omi/internal/game"
)

func testConfig() config.Config {
	return config.Config{AccessTTL: time.Hour, RefreshTTL: 24 * time.Hour, RoomTTL: time.Minute,
		Turn: 30 * time.Second, Grace: 2 * time.Minute, Heartbeat: time.Second, Target: 5, MaxConnections: 256}
}

func TestHTTPPolicyAndInputValidation(t *testing.T) {
	s := New(testConfig(), nil, slog.New(slog.NewTextHandler(io.Discard, nil)))
	for _, tc := range []struct {
		method, path, body, origin string
		status                     int
	}{
		{"GET", "/health/live", "", "", 200},
		{"GET", "/api/v1/rooms/current", "", "", 401},
		{"GET", "/metrics", "", "", 404},
		{"POST", "/api/v1/auth/guest", `{"display_name":"a","player_id":"b"}`, "", 400},
		{"POST", "/api/v1/auth/guest", `{}{}`, "", 400},
		{"POST", "/api/v1/auth/guest", `{"display_name":"a","DISPLAY_NAME":"b"}`, "", 400},
		{"POST", "/api/v1/auth/guest", `{"display_name":"   "}`, "", 400},
		{"POST", "/api/v1/auth/guest", strings.Repeat("x", 9000), "", 413},
		{"GET", "/health/live", "", "https://denied.example", 403},
	} {
		req := httptest.NewRequest(tc.method, tc.path, bytes.NewBufferString(tc.body))
		req.Header.Set("Content-Type", "application/json")
		if tc.origin != "" {
			req.Header.Set("Origin", tc.origin)
		}
		w := httptest.NewRecorder()
		s.Handler().ServeHTTP(w, req)
		if w.Code != tc.status || w.Header().Get("X-Request-ID") == "" {
			t.Errorf("%s %d instead of %d: %s", tc.path, w.Code, tc.status, w.Body)
		}
	}
}

func fixture(t *testing.T) (*Server, *room, time.Time) {
	t.Helper()
	s := New(testConfig(), nil, slog.New(slog.NewTextHandler(io.Discard, nil)))
	now := time.Now().UTC()
	r := &room{ID: uuid(), Host: "A", Status: ready, Settings: game.Settings{Target: 5, TieBonus: "accumulate"}, Expires: now.Add(time.Minute)}
	for i, id := range []string{"A", "B", "C", "D"} {
		r.Members = append(r.Members, member{MemberView: MemberView{profile: profile{ID: id, Name: id}, Seat: i, Team: i % 2, Connected: true, Ready: true}, Connection: id})
	}
	if _, err := s.start(r, now); err != nil {
		t.Fatal(err)
	}
	r.Match.Version = 1
	return s, r, now
}

func TestDisconnectRecovery(t *testing.T) {
	for _, stage := range []string{"before_trump", "during_trump", "active_turn", "between_tricks", "between_hands"} {
		t.Run(stage, func(t *testing.T) {
			s, r, now := fixture(t)
			st := &r.Match.State
			if stage == "active_turn" || stage == "between_tricks" || stage == "between_hands" {
				if _, err := st.SelectTrump(st.Turn, "S"); err != nil {
					t.Fatal(err)
				}
				count := map[string]int{"active_turn": 1, "between_tricks": 4, "between_hands": 32}[stage]
				for range count {
					if _, err := st.PlayCard(st.Turn, st.Private(st.Turn).Legal[0], game.Secure); err != nil {
						t.Fatal(err)
					}
				}
			}
			i := st.Turn
			before := st.Private(i).Hand
			phase := st.Phase
			if len(s.connectionChange(r, r.Members[i].ID, r.Members[i].Connection, false, now)) != 2 || st.Phase != game.Paused {
				t.Fatal(st.Phase)
			}
			if !reflect.DeepEqual(st.Private(i).Hand, before) {
				t.Fatal("disconnect changed cards")
			}
			if _, err := s.play(r, i, command{Kind: "game.trump.select", Version: 1, Suit: "H"}, now); err == nil {
				t.Fatal("disconnected player acted")
			}
			s.connectionChange(r, r.Members[i].ID, "new", true, now.Add(time.Second))
			if st.Phase != phase || r.Match.TurnDeadline == nil || r.Match.RecoveryDeadline != nil {
				t.Fatal(st.Phase)
			}
		})
	}
}

func TestTimeoutAbandonsWithoutScoring(t *testing.T) {
	s, r, now := fixture(t)
	if len(s.expireDue(r, now.Add(s.cfg.Turn))) != 1 || r.Match.State.Phase != game.Paused {
		t.Fatal(r.Match.State.Phase)
	}
	if len(s.expireDue(r, now.Add(s.cfg.Turn+s.cfg.Grace))) != 1 || r.Match.State.Phase != game.Abandoned {
		t.Fatal(r.Match.State.Phase)
	}
	if r.Match.State.Scores != [2]int{} || r.Match.State.Winner != nil {
		t.Fatal("fabricated score")
	}
}

func TestProjectionDoesNotExposeHands(t *testing.T) {
	_, r, _ := fixture(t)
	view := r.Match.view(r.ID, r.view().Members, 0, 45*time.Second)
	if view.TurnDurationMS != 45000 {
		t.Fatal("wrong configured turn duration in snapshot")
	}
	encoded, err := json.Marshal(view)
	if err != nil {
		t.Fatal(err)
	}
	for _, hand := range r.Match.State.Hands[1:] {
		for _, card := range hand {
			if bytes.Contains(encoded, []byte(`"`+string(card)+`"`)) {
				t.Fatal("opponent card in snapshot")
			}
		}
	}
	for _, card := range r.Match.State.Undealt {
		if bytes.Contains(encoded, []byte(`"`+string(card)+`"`)) {
			t.Fatal("undealt card in snapshot")
		}
	}
	if view.Public.Counts != [4]int{4, 4, 4, 4} {
		t.Fatal(view.Public.Counts)
	}
}

func TestTicketAndAccessTokenSyntax(t *testing.T) {
	if !validToken(token()) || validToken("token") {
		t.Fatal("invalid token factory")
	}
	r := httptest.NewRequest(http.MethodGet, "/", nil)
	r.Header.Set("Authorization", "Bearer one")
	r.Header.Add("Authorization", "Bearer two")
	if bearer(r) != "" {
		t.Fatal("ambiguous authorization accepted")
	}
}

func TestLobbyPermissionsAndSeatInvariants(t *testing.T) {
	s, r, now := fixture(t)
	r.Match = nil
	r.Status = ready
	assign := command{Kind: "room.team.assign", Seats: []string{"D", "B", "C", "A"}}
	if _, err := s.apply(r, "B", assign, now); err != forbidden {
		t.Fatal(err)
	}
	if _, err := s.apply(r, "A", assign, now); err != nil {
		t.Fatal(err)
	}
	seen := map[int]bool{}
	for _, m := range r.Members {
		if seen[m.Seat] || m.Ready || m.Team != m.Seat%2 {
			t.Fatal(m)
		}
		seen[m.Seat] = true
	}
	if s.remove(r, r.index("A"), now) == nil || r.Host == "A" {
		t.Fatal("host was not transferred")
	}
}

func TestAvatarValidation(t *testing.T) {
	for _, id := range []string{"auto", "portrait-01", "portrait-09", "portrait-10", "portrait-16"} {
		if !validAvatar(id) {
			t.Errorf("rejected valid avatar %q", id)
		}
	}
	for _, id := range []string{"", "portrait-00", "portrait-17", "portrait-1", "portrait-+1", "https://example.com/a.svg", "data:image/svg+xml"} {
		if validAvatar(id) {
			t.Errorf("accepted invalid avatar %q", id)
		}
	}
}
