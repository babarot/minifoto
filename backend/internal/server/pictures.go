package server

import (
	"context"
	"encoding/base64"
	"errors"
	"io"
	"io/fs"
	"maps"
	"net/http"
	"slices"
	"strconv"
	"strings"

	"github.com/babarot/minifoto/backend/internal/photo"
)

// Pictures gives the pictures of photos.
type Pictures interface {
	// Thumbnail and Preview give the small and the large picture. The error
	// is fs.ErrNotExist when there is none. Any other goes into the log, so
	// it must hold nothing about a photo.
	Thumbnail(ctx context.Context, id photo.ID) (photo.Image, error)
	Preview(ctx context.Context, id photo.ID) (photo.Image, error)
	// Original gives the file itself, or what it became when the photo was
	// edited in Immich. Its errors are like those of the two above.
	Original(ctx context.Context, id photo.ID) (photo.Image, error)
	// Video gives a video as it is to be played. Without a part, that is all
	// of it. With one, it is all of it or that part, and the error is a
	// photo.OutsideError when the video ends before it.
	Video(ctx context.Context, id photo.ID, part *photo.Range) (photo.Video, error)
	// Info tells about the file of a photo or a video.
	Info(ctx context.Context, id photo.ID) (photo.Info, error)
}

// pictureTypes are the types that are let through. SVG is not among them: it
// can run a script.
var pictureTypes = []string{"image/avif", "image/gif", "image/jpeg", "image/jxl", "image/png", "image/webp"}

// maxThumbhash is more bytes than any thumbhash has.
const maxThumbhash = 64

// picture answers with what get gives, while it is still being received.
func (s *Server) picture(get func(context.Context, photo.ID) (photo.Image, error)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		// The context is over when the browser leaves, which stops the
		// request to Immich
		img, err := get(r.Context(), photo.ID(r.PathValue("id")))
		if err != nil {
			s.nothingFrom(w, r, err)
			return
		}
		defer func() { _ = img.Body.Close() }()
		mediaType, ok := oneOf(pictureTypes, img.Type)
		if !ok {
			s.immichFailed(w, r, errors.New("an answer that is not a picture"))
			return
		}
		cache := "no-store"
		// Without a size, nobody might notice that a part is missing
		if img.Size > 0 && s.mayKeep(r.URL.Query().Get("v")) {
			cache = forever
		}
		s.pass(w, r, img, http.StatusOK, http.Header{"Content-Type": {mediaType}, "Cache-Control": {cache}})
	}
}

// oneOf gives a media type as it is among those that are let through.
func oneOf(types []string, given string) (mediaType string, ok bool) {
	given, _, _ = strings.Cut(given, ";")
	i := slices.Index(types, strings.ToLower(strings.TrimSpace(given)))
	if i < 0 {
		return "", false
	}
	return types[i], true
}

// nothingFrom answers when Immich gave an error in the place of a file.
func (s *Server) nothingFrom(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case r.Context().Err() != nil:
		panic(http.ErrAbortHandler)
	case errors.Is(err, fs.ErrNotExist):
		s.fail(w, r, http.StatusNotFound, NoPicture)
	default:
		s.immichFailed(w, r, err)
	}
}

// pass sends a file on while it is still being received, so that no more of
// it is here than is on its way. When the browser reads no further, neither
// does this. The header has what is said of the file, but for its size.
func (s *Server) pass(w http.ResponseWriter, r *http.Request, img photo.Image, status int, header http.Header) {
	if img.Size == 0 {
		s.immichFailed(w, r, errors.New("an empty file"))
		return
	}
	// Not before it is known that there is something: fail would keep the
	// Cache-Control, and browsers the failure for a year
	h := w.Header()
	maps.Copy(h, header)
	if img.Size > 0 {
		h.Set("Content-Length", strconv.FormatInt(img.Size, 10))
	}
	w.WriteHeader(status)
	if r.Method == http.MethodHead {
		return
	}
	from := &source{Reader: img.Body}
	var body io.Reader = from
	if img.Size > 0 {
		// Anything more would be read as the start of the next answer
		body = io.LimitReader(from, img.Size)
	}
	if _, err := io.Copy(w, body); err != nil {
		// An error of the browser's side is not logged: it holds the
		// address of the browser
		if from.err != nil && r.Context().Err() == nil {
			s.logImmich(from.err)
		}
		// Returning would end the answer as if it were whole
		panic(http.ErrAbortHandler)
	}
	s.logImmich(nil)
}

// mayKeep tells whether v, from the URL of a picture, changes whenever the
// picture does. It is the thumbnail version, a dash, and the thumbhash in
// base64, which the photo has only once its pictures are made.
func (s *Server) mayKeep(v string) bool {
	version, hash, _ := strings.Cut(v, "-")
	b, err := base64.StdEncoding.DecodeString(hash)
	return version == s.thumbnailVersion && err == nil && len(b) > 0 && len(b) <= maxThumbhash
}

func (s *Server) immichFailed(w http.ResponseWriter, r *http.Request, err error) {
	s.logImmich(err)
	s.fail(w, r, http.StatusBadGateway, ImmichFailed)
}

// logImmich tells why Immich gave no picture, or with nil, that it gave one.
// A screen asks for many pictures at once, so the same reason is not told
// again until one came.
func (s *Server) logImmich(err error) {
	var why string
	if err != nil {
		why = err.Error()
	}
	s.mu.Lock()
	again := why == s.lastFailure
	s.lastFailure = why
	s.mu.Unlock()
	if err != nil && !again {
		s.log.Warn("no picture from Immich", "error", why)
	}
}

// source keeps the error of reading, to tell it from one of writing.
type source struct {
	io.Reader
	err error
}

func (s *source) Read(p []byte) (int, error) {
	n, err := s.Reader.Read(p)
	if err != nil && !errors.Is(err, io.EOF) {
		s.err = err
	}
	return n, err
}
