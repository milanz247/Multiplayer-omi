package frontend

import (
	"bytes"
	"embed"
	"io/fs"
	"net/http"
	"path"
	"regexp"
	"strings"
	"time"
)

//go:embed embed
var content embed.FS

var (
	historyRoute = regexp.MustCompile(`^/history(?:/[0-9a-f-]{36})?$`)
	hashedAsset  = regexp.MustCompile(`^/assets/[^/]+-[A-Za-z0-9_-]{8,}\.[a-z0-9]+$`)
)

// WithApp serves the built PWA alongside the existing backend. With no
// generated assets it leaves the API handler available for Vite development.
func WithApp(api http.Handler) http.Handler {
	files, err := fs.Sub(content, "embed/dist")
	if err != nil {
		return api
	}
	return withFiles(api, files)
}

func withFiles(api http.Handler, files fs.FS) http.Handler {
	if _, err := fs.Stat(files, "index.html"); err != nil {
		return api
	}

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		url := r.URL.Path
		if url == "/metrics" || url == "/api" || url == "/health" || strings.HasPrefix(url, "/api/") || strings.HasPrefix(url, "/health/") {
			api.ServeHTTP(w, r)
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			api.ServeHTTP(w, r)
			return
		}

		name := strings.TrimPrefix(url, "/")
		cache := "no-cache"
		switch {
		case url == "/" || url == "/table" || url == "/practice" || historyRoute.MatchString(url):
			if url != "/" && !strings.Contains(r.Header.Get("Accept"), "text/html") {
				http.NotFound(w, r)
				return
			}
			name = "index.html"
		case url == "/sw.js":
			w.Header().Set("Service-Worker-Allowed", "/")
		case url == "/manifest.webmanifest":
			w.Header().Set("Content-Type", "application/manifest+json")
		case hashedAsset.MatchString(url):
			cache = "public, max-age=31536000, immutable"
		case strings.HasPrefix(url, "/icons/"), strings.HasPrefix(url, "/art/"):
		default:
			http.NotFound(w, r)
			return
		}
		if !fs.ValidPath(name) {
			http.NotFound(w, r)
			return
		}
		data, err := fs.ReadFile(files, name)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Cache-Control", cache)
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "same-origin")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws: wss:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
		http.ServeContent(w, r, path.Base(name), time.Time{}, bytes.NewReader(data))
	})
}
