package frontend

import (
	"bytes"
	"embed"
	"io/fs"
	"net/http"
	"path"
	"regexp"
	"strconv"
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
		case url == "/" || url == "/index.html" || url == "/table" || url == "/practice" || historyRoute.MatchString(url):
			if url != "/" && url != "/index.html" && !strings.Contains(r.Header.Get("Accept"), "text/html") {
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
		// Keep the public URL and MIME type identical across both representations.
		file := name
		if strings.HasSuffix(name, ".wasm") || strings.HasSuffix(name, ".svg") {
			w.Header().Add("Vary", "Accept-Encoding")
			if r.Header.Get("Range") == "" && acceptsGzip(r.Header.Get("Accept-Encoding")) {
				if _, err := fs.Stat(files, name+".gz"); err == nil {
					file += ".gz"
					w.Header().Set("Content-Encoding", "gzip")
				}
			}
		}
		if strings.HasSuffix(name, ".wasm") {
			w.Header().Set("Content-Type", "application/wasm")
		}
		data, err := fs.ReadFile(files, file)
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

func acceptsGzip(header string) bool {
	for entry := range strings.SplitSeq(header, ",") {
		name, params, _ := strings.Cut(entry, ";")
		if !strings.EqualFold(strings.TrimSpace(name), "gzip") {
			continue
		}
		if params == "" {
			return true
		}
		key, value, _ := strings.Cut(params, "=")
		q, err := strconv.ParseFloat(strings.TrimSpace(value), 64)
		return strings.EqualFold(strings.TrimSpace(key), "q") && err == nil && q > 0 && q <= 1
	}
	return false
}
