// Package server answers the browser: the API of minifoto and the pages of
// the web UI, all of them under a path that starts with the token.
package server

import (
	"bytes"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io/fs"
	"log/slog"
	"net/http"
	"path"
	"runtime"
	"runtime/debug"
	"strconv"
	"strings"
	"sync"
)

// BuildHeader carries the build of the UI in the server, on every answer of
// the API.
const BuildHeader = "X-Minifoto-Build"

// ChangeHeader is on every request of the UI that changes something. Another
// site can make a browser send a form here, but not a header of its own.
const ChangeHeader = "X-Minifoto"

const (
	forever  = "private, max-age=31536000, immutable"
	notBuilt = "The web UI is not built into this binary. Build it with mise run build."
)

// csp lets the UI load from this server, and the map from OpenFreeMap. The
// inline styles are the ones MapLibre and React set on elements.
const csp = "default-src 'self'; " +
	"img-src 'self' data: blob: https://tiles.openfreemap.org; " +
	"connect-src 'self' https://tiles.openfreemap.org; " +
	"style-src 'self' 'unsafe-inline'; " +
	"object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'"

// apiCSP is for the answers of the API. A photo opened by itself is a page of
// this origin, and an SVG among them could run a script that reads the token.
const apiCSP = "default-src 'none'; sandbox"

// Server is the handler for every request.
type Server struct {
	token string
	ui    fs.FS
	index []byte
	build string
	log   *slog.Logger
	api   *http.ServeMux
	// thumbnailVersion is written as in the URL of a picture.
	thumbnailVersion string

	mu sync.Mutex
	// lastFailure is why Immich gave no picture the last time, or empty.
	lastFailure string
}

// Options are what a Server is made of.
type Options struct {
	Token string
	// UI may hold no index.html when it was not built.
	UI       fs.FS
	Log      *slog.Logger
	Pictures Pictures
	// ThumbnailVersion is in the URL of every picture a browser keeps.
	ThumbnailVersion int
}

// New makes a server.
func New(o Options) (*Server, error) {
	if o.Token == "" {
		return nil, errors.New("no token: everyone would be let in")
	}
	if o.Pictures == nil {
		return nil, errors.New("nothing to get pictures from")
	}
	s := &Server{
		token: o.Token, ui: o.UI, log: o.Log, api: http.NewServeMux(),
		thumbnailVersion: strconv.Itoa(o.ThumbnailVersion),
	}
	b, err := fs.ReadFile(o.UI, "index.html")
	switch {
	case errors.Is(err, fs.ErrNotExist):
	case err != nil:
		return nil, err
	default:
		// Vite names the files by their content and index.html names the
		// files, so the build is known by index.html alone
		sum := sha256.Sum256(b)
		s.build = hex.EncodeToString(sum[:8])
		if s.index, err = intoPage(b, o.Token, s.build); err != nil {
			return nil, err
		}
	}
	s.api.HandleFunc("GET /status", s.status)
	s.api.HandleFunc("GET /photo/{id}/thumb", s.picture(o.Pictures.Thumbnail))
	s.api.HandleFunc("GET /photo/{id}/preview", s.picture(o.Pictures.Preview))
	s.api.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		s.fail(w, http.StatusNotFound, NoSuchAPI)
	})
	return s, nil
}

// intoPage puts what is known only when the server runs into index.html.
// The base goes before every element that has a URL.
func intoPage(index []byte, token, build string) ([]byte, error) {
	const head = "<head>"
	if bytes.Count(index, []byte(head)) != 1 {
		return nil, errors.New("index.html: want one <head>")
	}
	add := head + `<base href="/` + html.EscapeString(token) + `/"><meta name="minifoto-build" content="` + build + `">`
	return bytes.Replace(index, []byte(head), []byte(add), 1), nil
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	defer s.logPanic()
	h := w.Header()
	// The token is in the URL, so no other site may be told of it
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("X-Content-Type-Options", "nosniff")

	first, rest, slash := strings.Cut(strings.TrimPrefix(r.URL.Path, "/"), "/")
	if subtle.ConstantTimeCompare([]byte(first), []byte(s.token)) != 1 {
		h.Set("Cache-Control", "no-store")
		http.NotFound(w, r)
		return
	}
	if !slash {
		http.Redirect(w, r, "/"+s.token+"/", http.StatusPermanentRedirect)
		return
	}
	if name, ok := strings.CutPrefix(rest, "api/"); ok {
		s.serveAPI(w, r, "/"+name)
		return
	}
	s.static(w, r, rest)
}

// serveAPI is the one way into the API, so what holds for all of it is here.
func (s *Server) serveAPI(w http.ResponseWriter, r *http.Request, name string) {
	h := w.Header()
	h.Set(BuildHeader, s.build)
	h.Set("Content-Security-Policy", apiCSP)
	// The mux would send api//status on to /status, without the token
	if path.Clean(name) != name {
		s.fail(w, http.StatusNotFound, NoSuchAPI)
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead && r.Header.Get(ChangeHeader) == "" {
		s.fail(w, http.StatusForbidden, NotFromUI)
		return
	}
	r2 := r.Clone(r.Context())
	r2.URL.Path, r2.URL.RawPath = name, ""
	s.api.ServeHTTP(w, r2)
}

// logPanic tells of a handler that broke, and drops the connection: part of
// an answer may be out already. What it panicked with is told only when it
// comes from Go itself, since anything else could hold a name or a path.
func (s *Server) logPanic() {
	v := recover()
	if v == nil {
		return
	}
	if err, ok := v.(error); !ok || !errors.Is(err, http.ErrAbortHandler) {
		what := fmt.Sprintf("%T", v)
		if err, ok := v.(runtime.Error); ok {
			what = err.Error()
		}
		s.log.Error("a handler panicked", "panic", what, "stack", string(debug.Stack()))
	}
	panic(http.ErrAbortHandler)
}

// static serves the UI. Safari drops a page in the background and loads it
// again from the URL it was at, so every path but a file is index.html.
func (s *Server) static(w http.ResponseWriter, r *http.Request, name string) {
	h := w.Header()
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		h.Set("Allow", "GET, HEAD")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if name != "" && name != "index.html" && fs.ValidPath(name) {
		if st, err := fs.Stat(s.ui, name); err == nil && !st.IsDir() {
			if strings.HasPrefix(name, "assets/") {
				h.Set("Cache-Control", forever)
			} else {
				h.Set("Cache-Control", "no-cache")
			}
			http.ServeFileFS(w, r, s.ui, name)
			return
		}
	}
	h.Set("Cache-Control", "no-store")
	// A page from before an update asks for files that are gone. It must
	// see that, not get a page under the name of a script
	if strings.HasPrefix(name, "assets/") {
		http.NotFound(w, r)
		return
	}
	if s.index == nil {
		http.Error(w, notBuilt, http.StatusNotFound)
		return
	}
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Content-Security-Policy", csp)
	if _, err := w.Write(s.index); err != nil {
		s.log.Debug("write the page", "error", err)
	}
}

func (s *Server) status(w http.ResponseWriter, _ *http.Request) {
	s.answer(w, http.StatusOK, Status{Build: s.build})
}

func (s *Server) fail(w http.ResponseWriter, status int, code FailureCode) {
	s.answer(w, status, Failure{Code: code})
}

func (s *Server) answer(w http.ResponseWriter, status int, v any) {
	h := w.Header()
	if h.Get("Cache-Control") == "" {
		h.Set("Cache-Control", "no-store")
	}
	h.Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(v); err != nil {
		s.log.Debug("write an answer", "error", err)
	}
}
