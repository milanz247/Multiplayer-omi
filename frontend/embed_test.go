package frontend

import (
	"io/fs"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

func TestRoutesAndCache(t *testing.T) {
	api := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusNotFound)
	})
	app := withFiles(api, fstest.MapFS{
		"index.html":              &fstest.MapFile{Data: []byte("<!doctype html><title>OMI</title>")},
		"sw.js":                   &fstest.MapFile{Data: []byte("self.addEventListener('install', () => {});")},
		"manifest.webmanifest":    &fstest.MapFile{Data: []byte("{}")},
		"assets/main-E1e2DD3a.js": &fstest.MapFile{Data: []byte("export {}")},
	})
	for _, tt := range []struct {
		path, mime, cache string
		status            int
	}{
		{"/", "text/html", "no-cache", 200},
		{"/index.html", "text/html", "no-cache", 200},
		{"/table", "text/html", "no-cache", 200},
		{"/practice", "text/html", "no-cache", 200},
		{"/history/30000000-0000-4000-8000-000000000000", "text/html", "no-cache", 200},
		{"/api/v1/missing", "application/json", "", 404},
		{"/health/ready", "application/json", "", 404},
		{"/sw.js", "javascript", "no-cache", 200},
		{"/manifest.webmanifest", "application/manifest+json", "no-cache", 200},
		{"/assets/main-E1e2DD3a.js", "javascript", "immutable", 200},
		{"/assets/missing.js", "text/plain", "", 404},
		{"/unrecognized", "text/plain", "", 404},
	} {
		r := httptest.NewRequest(http.MethodGet, tt.path, nil)
		r.Header.Set("Accept", "text/html")
		w := httptest.NewRecorder()
		app.ServeHTTP(w, r)
		if w.Code != tt.status || !strings.Contains(w.Header().Get("Content-Type"), tt.mime) || !strings.Contains(w.Header().Get("Cache-Control"), tt.cache) {
			t.Errorf("%s: got %d %v", tt.path, w.Code, w.Header())
		}
	}
}

func TestBuiltPWA(t *testing.T) {
	files, err := fs.Sub(content, "embed/dist")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = fs.Stat(files, "index.html"); err != nil {
		t.Skip("run npm --prefix frontend run build to include the production PWA")
	}
	app := WithApp(http.NotFoundHandler())
	for _, item := range []struct{ route, contains string }{
		{"/", "<title>OMI"},
		{"/manifest.webmanifest", "\"display\": \"standalone\""},
		{"/sw.js", "omi-shell-"},
	} {
		response := httptest.NewRecorder()
		app.ServeHTTP(response, httptest.NewRequest(http.MethodGet, item.route, nil))
		if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), item.contains) {
			t.Fatalf("%s status=%d", item.route, response.Code)
		}
		if item.route == "/sw.js" && strings.Contains(response.Body.String(), "/api/v1") {
			t.Fatal("API paths appeared in service worker cache configuration")
		}
	}
}

func TestEngineEncoding(t *testing.T) {
	const name = "assets/higanna-abcde123.wasm"
	app := withFiles(http.NotFoundHandler(), fstest.MapFS{
		"index.html": &fstest.MapFile{},
		name:         &fstest.MapFile{Data: []byte("original")},
		name + ".gz": &fstest.MapFile{Data: []byte("compressed")},
	})
	for _, tc := range []struct{ accept, encoding, body string }{
		{"br, gzip", "gzip", "compressed"},
		{"GZIP; q=0.5", "gzip", "compressed"},
		{"br, gzip;q=0", "", "original"},
		{"", "", "original"},
	} {
		req := httptest.NewRequest("GET", "/"+name, nil)
		req.Header.Set("Accept-Encoding", tc.accept)
		w := httptest.NewRecorder()
		app.ServeHTTP(w, req)
		if w.Code != 200 || w.Body.String() != tc.body || w.Header().Get("Content-Encoding") != tc.encoding ||
			w.Header().Get("Vary") != "Accept-Encoding" || w.Header().Get("Content-Type") != "application/wasm" {
			t.Fatalf("%q: %d %v %q", tc.accept, w.Code, w.Header(), w.Body.String())
		}
	}
}
