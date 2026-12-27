package server

import (
	"bytes"
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"testing/fstest"
)

// request asks a server with headers, given as names and values in turns.
func request(t *testing.T, s http.Handler, method, path string, headers ...string) *http.Response {
	t.Helper()
	r := httptest.NewRequest(method, "/"+token+"/"+path, nil)
	for i := 0; i < len(headers); i += 2 {
		r.Header.Set(headers[i], headers[i+1])
	}
	w := httptest.NewRecorder()
	s.ServeHTTP(w, r)
	return w.Result()
}

// content is the body as it was before it was compressed.
func content(t *testing.T, r *http.Response) string {
	t.Helper()
	b, err := io.ReadAll(r.Body)
	if err != nil {
		t.Fatal(err)
	}
	if n := r.Header.Get("Content-Length"); n != strconv.Itoa(len(b)) {
		t.Errorf("Content-Length %q for %d bytes", n, len(b))
	}
	if r.Header.Get("Content-Encoding") == "" {
		return string(b)
	}
	z, err := gzip.NewReader(bytes.NewReader(b))
	if err != nil {
		t.Fatal(err)
	}
	if b, err = io.ReadAll(z); err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestWhoTakesGzip(t *testing.T) {
	for header, want := range map[string]bool{
		"":                          false,
		"gzip":                      true,
		"gzip, deflate":             true,
		"br;q=1.0, GZIP ; Q=0.5, *": true,
		"deflate,gzip;q=0.001":      true,
		"gzip;q=0":                  false,
		"gzip; q=0.000, br":         false,
		"gzip;q=much":               false,
		"br":                        false,
		"x-gzip-like":               false,
		"*":                         false,
		"identity":                  false,
	} {
		r := httptest.NewRequest("GET", "/", nil)
		if header != "" {
			r.Header.Set("Accept-Encoding", header)
		}
		if got := takesGzip(r); got != want {
			t.Errorf("%q: %v, want %v", header, got, want)
		}
	}
	r := httptest.NewRequest("GET", "/", nil)
	r.Header.Add("Accept-Encoding", "br")
	r.Header.Add("Accept-Encoding", "gzip")
	if !takesGzip(r) {
		t.Error("gzip in a header of its own is not seen")
	}
}

func TestAnswersAreCompressed(t *testing.T) {
	s, err := New(options(built()))
	if err != nil {
		t.Fatal(err)
	}
	long := strings.Repeat("made up ", 1000)
	s.api.HandleFunc("GET /long", func(w http.ResponseWriter, r *http.Request) { s.answer(w, r, http.StatusOK, long) })
	want := `"` + long + `"` + "\n"
	for _, tt := range []struct{ name, path, takes, encoding, want string }{
		{"a long one", "api/long", "gzip", "gzip", want},
		{"a long one for a browser that does not take it", "api/long", "br", "", want},
		{"a short one", "api/nothing", "gzip", "", `{"code":"no_such_api"}` + "\n"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			r := request(t, s, "GET", tt.path, "Accept-Encoding", tt.takes)
			if got := r.Header.Get("Content-Encoding"); got != tt.encoding {
				t.Errorf("Content-Encoding %q, want %q", got, tt.encoding)
			}
			if got := r.Header.Get("Vary"); got != "Accept-Encoding" {
				t.Errorf("Vary %q", got)
			}
			if got := content(t, r); got != tt.want {
				t.Errorf("got %.50q, want %.50q", got, tt.want)
			}
		})
	}
}

func TestBuiltFilesAreCompressed(t *testing.T) {
	script, style := strings.Repeat("let a = 1\n", 500), strings.Repeat("a { top: 0 }\n", 500)
	ui := built()
	ui["assets/a.js"] = &fstest.MapFile{Data: []byte(script)}
	ui["assets/a.css"] = &fstest.MapFile{Data: []byte(style)}
	ui["assets/a.png"] = &fstest.MapFile{Data: []byte(style)}
	ui["icon.svg"] = &fstest.MapFile{Data: []byte(style)}
	s, err := New(options(ui))
	if err != nil {
		t.Fatal(err)
	}
	for _, tt := range []struct{ path, takes, encoding, mediaType, cache, vary, want string }{
		{"assets/a.js", "gzip", "gzip", "text/javascript; charset=utf-8", forever, "Accept-Encoding", script},
		{"assets/a.js", "br", "", "text/javascript; charset=utf-8", forever, "Accept-Encoding", script},
		{"assets/a.css", "gzip", "gzip", "text/css; charset=utf-8", forever, "Accept-Encoding", style},
		{"assets/a.png", "gzip", "", "image/png", forever, "Accept-Encoding", style},
		{"icon.svg", "gzip", "", "image/svg+xml", "no-cache", "", style},
	} {
		t.Run(tt.path+" with "+tt.takes, func(t *testing.T) {
			r := request(t, s, "GET", tt.path, "Accept-Encoding", tt.takes)
			for name, want := range map[string]string{
				"Content-Encoding": tt.encoding, "Content-Type": tt.mediaType, "Cache-Control": tt.cache, "Vary": tt.vary,
			} {
				if got := r.Header.Get(name); got != want {
					t.Errorf("%s %q, want %q", name, got, want)
				}
			}
			if got := content(t, r); r.StatusCode != http.StatusOK || got != tt.want {
				t.Errorf("%d with %.50q", r.StatusCode, got)
			}
		})
	}

	whole, _ := io.ReadAll(request(t, s, "GET", "assets/a.js", "Accept-Encoding", "gzip").Body)
	r := request(t, s, "GET", "assets/a.js", "Accept-Encoding", "gzip", "Range", "bytes=2-5")
	if b, _ := io.ReadAll(r.Body); r.StatusCode != http.StatusPartialContent || !bytes.Equal(b, whole[2:6]) || r.Header.Get("Content-Length") != "4" {
		t.Errorf("a range: %d with %q and %v", r.StatusCode, b, r.Header)
	}
	r = request(t, s, "GET", "assets/a.js", "Accept-Encoding", "gzip", "Range", "bytes=99999-")
	if b, _ := io.ReadAll(r.Body); r.StatusCode != http.StatusRequestedRangeNotSatisfiable || r.Header.Get("Cache-Control") == forever || r.Header.Get("Content-Encoding") != "" {
		t.Errorf("a range past the end: %d with %q and %v", r.StatusCode, b, r.Header)
	}
	r = request(t, s, "HEAD", "assets/a.js", "Accept-Encoding", "gzip")
	if r.Header.Get("Content-Length") != strconv.Itoa(len(whole)) || r.Header.Get("Content-Encoding") != "gzip" {
		t.Errorf("HEAD: %v", r.Header)
	}
	r = request(t, s, "GET", "assets/old.js", "Accept-Encoding", "gzip")
	if r.StatusCode != http.StatusNotFound || r.Header.Get("Cache-Control") != "no-store" {
		t.Errorf("a file that is gone: %d with %v", r.StatusCode, r.Header)
	}
}

// TestAnAnswerThatCannotBeWritten: half of it, or a failure under the name of
// something browsers keep, would be there for a year.
func TestAnAnswerThatCannotBeWritten(t *testing.T) {
	s, err := New(options(built()))
	if err != nil {
		t.Fatal(err)
	}
	s.api.HandleFunc("GET /broken", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", forever)
		s.answer(w, r, http.StatusOK, func() {})
	})
	srv := httptest.NewServer(s)
	defer srv.Close()
	if r, err := http.Get(srv.URL + "/" + token + "/api/broken"); err == nil {
		_ = r.Body.Close()
		t.Errorf("got %d with %v", r.StatusCode, r.Header)
	}
}
