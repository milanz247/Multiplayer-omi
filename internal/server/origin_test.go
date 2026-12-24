package server

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http/httptest"
	"strings"
	"testing"

	"omi/frontend"
)

func TestBrowserOriginPolicy(t *testing.T) {
	cfg := testConfig()
	cfg.Origins = []string{"http://localhost:5173", "https://omi.example.com"}
	api := frontend.WithApp(New(cfg, nil, slog.New(slog.NewTextHandler(io.Discard, nil))).Handler())

	for _, tc := range []struct {
		name, target, origin, referer, fetchSite string
		method, path                             string
		forwarded, repeated                      bool
		status                                   int
		code                                     string
	}{
		{"Vite keeps browser host", "http://127.0.0.1:5173", "http://127.0.0.1:5173", "http://127.0.0.1:5173/", "same-origin", "POST", "/api/v1/auth/guest", false, false, 400, "invalid_display_name"},
		{"localhost Vite", "http://localhost:5173", "http://localhost:5173", "http://localhost:5173/", "same-origin", "POST", "/api/v1/auth/guest", false, false, 400, "invalid_display_name"},
		{"integrated Go", "http://127.0.0.1:8080", "http://127.0.0.1:8080", "http://127.0.0.1:8080/", "same-origin", "POST", "/api/v1/auth/guest", false, false, 400, "invalid_display_name"},
		{"unlisted direct cross-origin", "http://127.0.0.1:8080", "http://127.0.0.1:5173", "http://127.0.0.1:5173/", "same-site", "POST", "/api/v1/auth/guest", false, false, 403, "origin_not_allowed"},
		{"explicit localhost dev", "http://127.0.0.1:8080", "http://localhost:5173", "http://localhost:5173/", "cross-site", "POST", "/api/v1/auth/guest", false, false, 400, "invalid_display_name"},
		{"TLS at Go", "https://localhost:8443", "https://localhost:8443", "", "same-origin", "POST", "/api/v1/auth/guest", false, false, 400, "invalid_display_name"},
		{"TLS terminated at Caddy", "http://omi.example.com", "https://omi.example.com", "", "same-origin", "POST", "/api/v1/auth/guest", false, false, 400, "invalid_display_name"},
		{"unconfigured public host cannot authorize itself", "http://untrusted.example", "http://untrusted.example", "", "same-origin", "POST", "/api/v1/auth/guest", false, false, 403, "origin_not_allowed"},
		{"scheme mismatch", "https://localhost:8443", "http://localhost:8443", "", "cross-site", "POST", "/api/v1/auth/guest", false, false, 403, "origin_not_allowed"},
		{"forwarded headers do not authorize", "http://127.0.0.1:8080", "https://untrusted.example", "https://untrusted.example/page", "same-origin", "POST", "/api/v1/auth/guest", true, false, 403, "origin_not_allowed"},
		{"duplicate origin", "http://127.0.0.1:5173", "http://127.0.0.1:5173", "", "same-origin", "POST", "/api/v1/auth/guest", false, true, 403, "origin_not_allowed"},
		{"opaque origin", "http://127.0.0.1:8080", "null", "", "cross-site", "POST", "/api/v1/auth/guest", false, false, 403, "origin_not_allowed"},
		{"allowed preflight", "http://127.0.0.1:8080", "http://localhost:5173", "", "cross-site", "OPTIONS", "/api/v1/auth/guest", false, false, 204, ""},
		{"untrusted preflight", "http://127.0.0.1:8080", "https://untrusted.example", "", "cross-site", "OPTIONS", "/api/v1/auth/guest", false, false, 403, "origin_not_allowed"},
		{"same origin still requires ticket", "http://127.0.0.1:5173", "http://127.0.0.1:5173", "", "same-origin", "GET", "/api/v1/ws", false, false, 401, "unauthorized"},
		{"ticket issue still requires bearer", "http://127.0.0.1:5173", "http://127.0.0.1:5173", "", "same-origin", "POST", "/api/v1/ws/ticket", false, false, 401, "unauthorized"},
		{"untrusted WebSocket origin", "http://127.0.0.1:8080", "https://untrusted.example", "", "cross-site", "GET", "/api/v1/ws", false, false, 403, "origin_not_allowed"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			// A blank name reaches the real guest validator without creating an account.
			req := httptest.NewRequest(tc.method, tc.target+tc.path, strings.NewReader(`{"display_name":" "}`))
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("Origin", tc.origin)
			req.Header.Set("Referer", tc.referer)
			req.Header.Set("Sec-Fetch-Site", tc.fetchSite)
			if tc.repeated {
				req.Header.Add("Origin", tc.origin)
			}
			if tc.forwarded {
				req.Header.Set("Forwarded", "host=untrusted.example;proto=https")
				req.Header.Set("X-Forwarded-Host", "untrusted.example")
				req.Header.Set("X-Forwarded-Proto", "https")
			}
			if tc.path == "/api/v1/ws" {
				req.Header.Set("Connection", "Upgrade")
				req.Header.Set("Upgrade", "websocket")
			}
			res := httptest.NewRecorder()
			api.ServeHTTP(res, req)
			if res.Code != tc.status {
				t.Errorf("status = %d; want %d", res.Code, tc.status)
			}
			wantOrigin := tc.origin
			if tc.status == 403 {
				wantOrigin = ""
			}
			if got := res.Header().Get("Access-Control-Allow-Origin"); got != wantOrigin {
				t.Errorf("allow-origin = %q; want %q", got, wantOrigin)
			}
			if tc.code != "" {
				var payload struct {
					Error fault `json:"error"`
				}
				if err := json.Unmarshal(res.Body.Bytes(), &payload); err != nil || payload.Error.Code != tc.code {
					t.Errorf("error code = %q; want %q", payload.Error.Code, tc.code)
				}
			}
		})
	}
}
