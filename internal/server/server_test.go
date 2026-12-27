package server

import (
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

const token = "test-token-test-token-00"

func built() fstest.MapFS {
	return fstest.MapFS{
		"index.html":     {Data: []byte(`<!doctype html><html><head><script src="./assets/a.js"></script></head></html>`)},
		"assets/a.js":    {Data: []byte("1")},
		"icon.png":       {Data: []byte("png")},
		"assets/x/.keep": {Data: nil},
	}
}

func get(t *testing.T, ui fstest.MapFS, method, path string) *http.Response {
	t.Helper()
	s, err := New(token, ui, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	w := httptest.NewRecorder()
	s.ServeHTTP(w, httptest.NewRequest(method, path, nil))
	return w.Result()
}

func body(t *testing.T, r *http.Response) string {
	t.Helper()
	var b strings.Builder
	if err := r.Write(&b); err != nil {
		t.Fatal(err)
	}
	return b.String()
}

func TestPaths(t *testing.T) {
	const html, js, json, text = "text/html; charset=utf-8", "text/javascript; charset=utf-8", "application/json", "text/plain; charset=utf-8"
	tests := []struct {
		name, method, path string
		code               int
		contentType, cache string
	}{
		{"no token", "GET", "/", 404, text, "no-store"},
		{"another token", "GET", "/other/", 404, text, "no-store"},
		{"the start of the token", "GET", "/test-token/", 404, text, "no-store"},
		{"a file without the token", "GET", "/assets/a.js", 404, text, "no-store"},
		{"the page", "GET", "/" + token + "/", 200, html, "no-store"},
		{"index.html by name", "GET", "/" + token + "/index.html", 200, html, "no-store"},
		{"a page deep in the UI", "GET", "/" + token + "/library/2026-01/abc", 200, html, "no-store"},
		{"a built file", "GET", "/" + token + "/assets/a.js", 200, js, forever},
		{"a built file that is gone", "GET", "/" + token + "/assets/old.js", 404, text, "no-store"},
		{"a directory of built files", "GET", "/" + token + "/assets/x", 404, text, "no-store"},
		{"a file without a hash in its name", "GET", "/" + token + "/icon.png", 200, "image/png", "no-cache"},
		{"the API", "GET", "/" + token + "/api/status", 200, json, "no-store"},
		{"no such API", "GET", "/" + token + "/api/nothing", 404, json, "no-store"},
		{"a post to a page", "POST", "/" + token + "/", 405, text, ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			r := get(t, built(), tt.method, tt.path)
			if r.StatusCode != tt.code {
				t.Errorf("status %d, want %d", r.StatusCode, tt.code)
			}
			if got := r.Header.Get("Content-Type"); got != tt.contentType {
				t.Errorf("Content-Type %q, want %q", got, tt.contentType)
			}
			if got := r.Header.Get("Cache-Control"); got != tt.cache {
				t.Errorf("Cache-Control %q, want %q", got, tt.cache)
			}
			if got := r.Header.Get("Referrer-Policy"); got != "no-referrer" {
				t.Errorf("Referrer-Policy %q", got)
			}
		})
	}
}

func TestTokenWithoutSlash(t *testing.T) {
	r := get(t, built(), "GET", "/"+token)
	if r.StatusCode != http.StatusPermanentRedirect || r.Header.Get("Location") != "/"+token+"/" {
		t.Errorf("got %d to %q", r.StatusCode, r.Header.Get("Location"))
	}
}

func TestPageKnowsItsPlaceAndBuild(t *testing.T) {
	page := body(t, get(t, built(), "GET", "/"+token+"/"))
	base := strings.Index(page, `<base href="/`+token+`/">`)
	if base < 0 || base > strings.Index(page, "<script") {
		t.Errorf("the base is not before the script: %s", page)
	}
	build := get(t, built(), "GET", "/"+token+"/api/status").Header.Get(BuildHeader)
	if build == "" || !strings.Contains(page, `<meta name="miniroll-build" content="`+build+`">`) {
		t.Errorf("the page does not name the build %q of the API: %s", build, page)
	}
}

func TestNotBuilt(t *testing.T) {
	r := get(t, fstest.MapFS{}, "GET", "/"+token+"/")
	if r.StatusCode != 404 || !strings.Contains(body(t, r), "mise run build") {
		t.Errorf("got %d", r.StatusCode)
	}
}
