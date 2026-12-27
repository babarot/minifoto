package server

import (
	"context"
	"errors"
	"io/fs"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/babarot/minifoto/backend/internal/library"
	"github.com/babarot/minifoto/backend/internal/photo"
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

// options are those of a server for ui with an empty library, whose photos
// have no pictures.
func options(ui fstest.MapFS) Options {
	none := func(context.Context, string, photo.ID) (photo.Image, error) { return photo.Image{}, fs.ErrNotExist }
	return Options{
		Token: token, UI: ui, Log: slog.New(slog.DiscardHandler), Pictures: pictures(none),
		Library: library.New(MonthShape), Ready: func() bool { return true },
	}
}

func get(t *testing.T, ui fstest.MapFS, method, path string) *http.Response {
	t.Helper()
	s, err := New(options(ui))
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
		{"an API with a slash too many", "GET", "/" + token + "/api//status", 404, json, "no-store"},
		{"an API by way of another", "GET", "/" + token + "/api/x/../status", 404, json, "no-store"},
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

func TestAPIAnswersRunNothing(t *testing.T) {
	for _, path := range []string{"status", "nothing"} {
		r := get(t, built(), "GET", "/"+token+"/api/"+path)
		if got := r.Header.Get("Content-Security-Policy"); got != apiCSP {
			t.Errorf("%s: Content-Security-Policy %q", path, got)
		}
	}
}

func TestChangesNeedTheHeaderOfTheUI(t *testing.T) {
	for _, method := range []string{"POST", "PUT", "PATCH", "DELETE"} {
		s, err := New(options(built()))
		if err != nil {
			t.Fatal(err)
		}
		reached := false
		s.api.HandleFunc(method+" /change", func(http.ResponseWriter, *http.Request) { reached = true })
		r := httptest.NewRequest(method, "/"+token+"/api/change", nil)
		w := httptest.NewRecorder()
		s.ServeHTTP(w, r)
		if w.Code != http.StatusForbidden || reached || !strings.Contains(w.Body.String(), string(NotFromUI)) {
			t.Errorf("%s without the header: %d, reached: %v", method, w.Code, reached)
		}
		r.Header.Set(ChangeHeader, "1")
		s.ServeHTTP(httptest.NewRecorder(), r)
		if !reached {
			t.Errorf("%s with the header does not get there", method)
		}
	}
}

func TestPanicIsLoggedWithoutWhatItHolds(t *testing.T) {
	var log strings.Builder
	o := options(built())
	o.Log = slog.New(slog.NewTextHandler(&log, nil))
	s, err := New(o)
	if err != nil {
		t.Fatal(err)
	}
	s.api.HandleFunc("GET /own", func(http.ResponseWriter, *http.Request) { panic("a name of someone") })
	s.api.HandleFunc("GET /go", func(_ http.ResponseWriter, r *http.Request) { _ = []int{}[len(r.Method)] })
	s.api.HandleFunc("GET /gone", func(http.ResponseWriter, *http.Request) { panic(http.ErrAbortHandler) })
	for _, tt := range []struct{ path, want string }{
		{"own", "panic=string"},
		{"go", "index out of range"},
		{"gone", ""},
	} {
		log.Reset()
		func() {
			defer func() {
				v := recover()
				if err, ok := v.(error); !ok || !errors.Is(err, http.ErrAbortHandler) {
					t.Errorf("%s: went on with %v", tt.path, v)
				}
			}()
			s.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest("GET", "/"+token+"/api/"+tt.path, nil))
		}()
		got := log.String()
		if !strings.Contains(got, tt.want) || (tt.want == "") != (got == "") {
			t.Errorf("%s: logged %q, want %q in it", tt.path, got, tt.want)
		}
		if strings.Contains(got, "someone") || strings.Contains(got, token) {
			t.Errorf("%s: the log holds what it must not: %s", tt.path, got)
		}
	}
}

func TestNewWantsWhatItIsMadeOf(t *testing.T) {
	for name, forget := range map[string]func(*Options){
		"a token":   func(o *Options) { o.Token = "" },
		"pictures":  func(o *Options) { o.Pictures = nil },
		"a library": func(o *Options) { o.Library = nil },
		"a way to know that the library was read": func(o *Options) { o.Ready = nil },
	} {
		o := options(built())
		forget(&o)
		if _, err := New(o); err == nil {
			t.Errorf("a server without %s was made", name)
		}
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
	if build == "" || !strings.Contains(page, `<meta name="minifoto-build" content="`+build+`">`) {
		t.Errorf("the page does not name the build %q of the API: %s", build, page)
	}
}

func TestAnotherUIIsAnotherBuild(t *testing.T) {
	ui := built()
	before := get(t, ui, "GET", "/"+token+"/api/status").Header.Get(BuildHeader)
	// A changed file has another name, which index.html holds
	ui["index.html"] = &fstest.MapFile{Data: []byte(strings.Replace(string(ui["index.html"].Data), "a.js", "b.js", 1))}
	if after := get(t, ui, "GET", "/"+token+"/api/status").Header.Get(BuildHeader); after == before {
		t.Errorf("the build is %q before and after the UI changed", after)
	}
}

func TestNotBuilt(t *testing.T) {
	r := get(t, fstest.MapFS{}, "GET", "/"+token+"/")
	if r.StatusCode != 404 || !strings.Contains(body(t, r), "mise run build") {
		t.Errorf("got %d", r.StatusCode)
	}
}
