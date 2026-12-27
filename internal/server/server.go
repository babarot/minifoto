// Package server answers the browser: the API of miniroll and the pages of
// the web UI, all of them under a path that starts with the token.
package server

import (
	"bytes"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"html"
	"io/fs"
	"log/slog"
	"net/http"
	"strings"
)

// BuildHeader carries the build of the UI in the server, on every answer of
// the API.
const BuildHeader = "X-Miniroll-Build"

const (
	forever  = "public, max-age=31536000, immutable"
	notBuilt = "The web UI is not built into this binary. Build it with mise run build."
)

// csp lets the UI load from this server, and the map from OpenFreeMap. The
// inline styles are the ones MapLibre and React set on elements.
const csp = "default-src 'self'; " +
	"img-src 'self' data: blob: https://tiles.openfreemap.org; " +
	"connect-src 'self' https://tiles.openfreemap.org; " +
	"style-src 'self' 'unsafe-inline'; " +
	"object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'"

// Server is the handler for every request.
type Server struct {
	token string
	ui    fs.FS
	index []byte
	build string
	log   *slog.Logger
	api   *http.ServeMux
}

// New makes a server for the UI in ui, which may hold no index.html when it
// was not built.
func New(token string, ui fs.FS, log *slog.Logger) (*Server, error) {
	s := &Server{token: token, ui: ui, log: log, api: http.NewServeMux()}
	b, err := fs.ReadFile(ui, "index.html")
	switch {
	case errors.Is(err, fs.ErrNotExist):
	case err != nil:
		return nil, err
	default:
		// Vite names the files by their content and index.html names the
		// files, so the build is known by index.html alone
		sum := sha256.Sum256(b)
		s.build = hex.EncodeToString(sum[:8])
		if s.index, err = intoPage(b, token, s.build); err != nil {
			return nil, err
		}
	}
	s.api.HandleFunc("GET /status", s.status)
	s.api.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		s.fail(w, http.StatusNotFound, "no such API")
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
	add := head + `<base href="/` + html.EscapeString(token) + `/"><meta name="miniroll-build" content="` + build + `">`
	return bytes.Replace(index, []byte(head), []byte(add), 1), nil
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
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
	if path, ok := strings.CutPrefix(rest, "api/"); ok {
		h.Set(BuildHeader, s.build)
		r2 := r.Clone(r.Context())
		r2.URL.Path, r2.URL.RawPath = "/"+path, ""
		s.api.ServeHTTP(w, r2)
		return
	}
	s.static(w, r, rest)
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

func (s *Server) fail(w http.ResponseWriter, code int, message string) {
	s.answer(w, code, Error{Error: message})
}

func (s *Server) answer(w http.ResponseWriter, code int, v any) {
	h := w.Header()
	if h.Get("Cache-Control") == "" {
		h.Set("Cache-Control", "no-store")
	}
	h.Set("Content-Type", "application/json")
	w.WriteHeader(code)
	if err := json.NewEncoder(w).Encode(v); err != nil {
		s.log.Debug("write an answer", "error", err)
	}
}
