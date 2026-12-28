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
	"net/url"
	"path"
	"runtime"
	"runtime/debug"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/babarot/minifoto/backend/internal/library"
)

// BuildHeader carries the build of the UI in the server, on every answer of
// the API.
const BuildHeader = "X-Minifoto-Build"

// ChangeHeader is on every request of the UI that changes something. Another
// site can make a browser send a form here, but not a header of its own.
const ChangeHeader = "X-Minifoto"

const (
	forever = "private, max-age=31536000, immutable"
	// worthCompressing is the size of an answer, in bytes, from which gzip
	// makes a difference.
	worthCompressing = 1024
	notBuilt         = "The web UI is not built into this binary. Build it with mise run build."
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
	// compressed are the files of ui that are also there in gzip.
	compressed map[string][]byte
	build      string
	log        *slog.Logger
	api        *http.ServeMux
	// thumbnailVersion is written as in the URL of a picture.
	thumbnailVersion string
	library          *library.Library
	ready            func() bool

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
	// Library is the list of photos.
	Library *library.Library
	// Ready tells whether the list was ever read. Until then an empty Library
	// does not mean that there are no photos. It is asked before Library is
	// read: the other way round, the list may come in between.
	Ready func() bool
}

// New makes a server.
func New(o Options) (*Server, error) {
	if o.Token == "" {
		return nil, errors.New("no token: everyone would be let in")
	}
	if o.Pictures == nil {
		return nil, errors.New("nothing to get pictures from")
	}
	if o.Library == nil || o.Ready == nil {
		return nil, errors.New("no list of photos")
	}
	s := &Server{
		token: o.Token, ui: o.UI, log: o.Log, api: http.NewServeMux(),
		thumbnailVersion: strconv.Itoa(o.ThumbnailVersion),
		library:          o.Library, ready: o.Ready,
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
		if s.compressed, err = compressAssets(o.UI); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return nil, err
		}
	}
	s.api.HandleFunc("GET /status", s.status)
	s.api.HandleFunc("GET /view/{key}", s.skeleton)
	s.api.HandleFunc("GET /view/{key}/{month}", s.month)
	s.api.HandleFunc("GET /photo/{id}/thumb", s.picture(o.Pictures.Thumbnail))
	s.api.HandleFunc("GET /photo/{id}/preview", s.picture(o.Pictures.Preview))
	s.api.HandleFunc("GET /photo/{id}/original", s.original(o.Pictures))
	s.api.HandleFunc("GET /photo/{id}/video", s.video(o.Pictures))
	s.api.HandleFunc("GET /photo/{id}/download", s.download(o.Pictures))
	s.api.HandleFunc("GET /photo/{id}/info", s.info(o.Pictures))
	s.api.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		s.fail(w, r, http.StatusNotFound, NoSuchAPI)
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

	// Still escaped, because the name of a place can have a slash in it. The
	// token has nothing to escape
	first, rest, slash := strings.Cut(strings.TrimPrefix(r.URL.EscapedPath(), "/"), "/")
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
	_, file, _ := strings.Cut(strings.TrimPrefix(r.URL.Path, "/"), "/")
	s.static(w, r, file)
}

// serveAPI is the one way into the API, so what holds for all of it is here.
// The name is the path from there on, still escaped.
func (s *Server) serveAPI(w http.ResponseWriter, r *http.Request, name string) {
	h := w.Header()
	h.Set(BuildHeader, s.build)
	h.Set("Content-Security-Policy", apiCSP)
	// The mux would send api//status on to /status, without the token. It
	// looks at the escaped path as well, so that is what is checked
	unescaped, err := url.PathUnescape(name)
	if err != nil || path.Clean(name) != name {
		s.fail(w, r, http.StatusNotFound, NoSuchAPI)
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead && r.Header.Get(ChangeHeader) == "" {
		s.fail(w, r, http.StatusForbidden, NotFromUI)
		return
	}
	r2 := r.Clone(r.Context())
	r2.URL.Path, r2.URL.RawPath = unescaped, name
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
				h.Set("Vary", "Accept-Encoding")
				if b, ok := s.compressed[name]; ok && takesGzip(r) {
					h.Set("Content-Encoding", "gzip")
					// ServeContent leaves it out for what is compressed
					h.Set("Content-Length", strconv.Itoa(len(b)))
					http.ServeContent(w, r, name, time.Time{}, bytes.NewReader(b))
					return
				}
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
	// The error is not logged, as in answer
	_, _ = w.Write(s.index)
}

func (s *Server) status(w http.ResponseWriter, r *http.Request) {
	s.answer(w, r, http.StatusOK, Status{Build: s.build})
}

func (s *Server) fail(w http.ResponseWriter, r *http.Request, status int, code FailureCode) {
	s.answer(w, r, status, Failure{Code: code})
}

// answer sends v as JSON. Nothing is sent before all of it is made, so that
// the browser is told the size, and notices when a part is missing: it keeps
// some answers for a year.
func (s *Server) answer(w http.ResponseWriter, r *http.Request, status int, v any) {
	b, err := json.Marshal(v)
	if err != nil {
		// A mistake in the program. The log gets no more than its type
		panic(err)
	}
	b = append(b, '\n')
	h := w.Header()
	if h.Get("Cache-Control") == "" {
		h.Set("Cache-Control", "no-store")
	}
	h.Set("Content-Type", "application/json")
	h.Set("Vary", "Accept-Encoding")
	if len(b) >= worthCompressing && takesGzip(r) {
		h.Set("Content-Encoding", "gzip")
		b = compress(b)
	}
	h.Set("Content-Length", strconv.Itoa(len(b)))
	w.WriteHeader(status)
	// It fails when the browser has left. The error is not logged, because
	// it holds the address of the browser
	_, _ = w.Write(b)
}
