package server

import (
	"errors"
	"fmt"
	"net/http"
	"slices"

	"github.com/babarot/minifoto/backend/internal/photo"
)

// originalTypes are the files a browser may be able to show in full size.
// Which it does is up to the UI. None can run a script. A file of another
// type is only given to be saved.
var originalTypes = slices.Concat(pictureTypes, []string{"image/bmp", "image/heic", "image/heif", "image/tiff"})

// videoTypes are the videos that some browser plays. Immich makes an MP4 of
// the others.
var videoTypes = []string{
	"video/3gpp", "video/mp2t", "video/mp4", "video/quicktime", "video/webm", "video/x-m4v", "video/x-matroska",
}

// savedTypes are what is saved under its own type.
var savedTypes = slices.Concat(originalTypes, videoTypes)

// None of these is kept by the browser. They are large, and the room it has
// is better used for the many small pictures, which would have to go. Also,
// the URL of a video stays the same when Immich is done converting it, and
// parts from before and after must not be mixed.

// original answers with the file of a photo, to look at it closely.
func (s *Server) original(from Pictures) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		img, err := from.Original(r.Context(), photo.ID(r.PathValue("id")))
		if err != nil {
			s.nothingFrom(w, r, err)
			return
		}
		defer func() { _ = img.Body.Close() }()
		mediaType, ok := oneOf(originalTypes, img.Type)
		if !ok {
			s.fail(w, r, http.StatusNotFound, NoPicture)
			return
		}
		s.pass(w, r, img, http.StatusOK, http.Header{"Content-Type": {mediaType}, "Cache-Control": {"no-store"}})
	}
}

// video answers with a video, or the part of it that is asked for. Safari
// plays none that does not come in parts.
func (s *Server) video(from Pictures) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var part *photo.Range
		// A Range means something for GET alone
		if r.Method == http.MethodGet {
			part = rangeOf(r.Header)
		}
		v, err := from.Video(r.Context(), photo.ID(r.PathValue("id")), part)
		if outside, ok := errors.AsType[*photo.OutsideError](err); ok {
			h := w.Header()
			h.Set("Accept-Ranges", "bytes")
			h.Set("Content-Range", fmt.Sprintf("bytes */%d", outside.Whole))
			s.fail(w, r, http.StatusRequestedRangeNotSatisfiable, NoSuchRange)
			return
		}
		if err != nil {
			s.nothingFrom(w, r, err)
			return
		}
		defer func() { _ = v.Body.Close() }()
		mediaType, ok := oneOf(videoTypes, v.Type)
		if !ok {
			s.fail(w, r, http.StatusNotFound, NoPicture)
			return
		}
		status, h := http.StatusOK, http.Header{"Content-Type": {mediaType}, "Cache-Control": {"no-store"}, "Accept-Ranges": {"bytes"}}
		if v.Part != nil {
			status = http.StatusPartialContent
			h.Set("Content-Range", fmt.Sprintf("bytes %d-%d/%d", v.Part.First, v.Part.First+v.Size-1, v.Part.Whole))
		}
		s.pass(w, r, v.Image, status, h)
	}
}

// download answers with the file of a photo or a video for the browser to
// save. It may be of any type: one that could be opened as a page is not told
// to be of that type.
func (s *Server) download(from Pictures) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		img, err := from.Original(r.Context(), photo.ID(r.PathValue("id")))
		if err != nil {
			s.nothingFrom(w, r, err)
			return
		}
		defer func() { _ = img.Body.Close() }()
		mediaType, ok := oneOf(savedTypes, img.Type)
		if !ok {
			mediaType = "application/octet-stream"
		}
		s.pass(w, r, img, http.StatusOK, http.Header{
			"Content-Type": {mediaType}, "Cache-Control": {"no-store"}, "Content-Disposition": {disposition(img.Name)},
		})
	}
}

// info answers with what the lists do not tell about a photo.
func (s *Server) info(from Pictures) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		i, err := from.Info(r.Context(), photo.ID(r.PathValue("id")))
		if err != nil {
			s.nothingFrom(w, r, err)
			return
		}
		s.logImmich(nil)
		s.answer(w, r, http.StatusOK, PhotoInfo{Type: i.Type, Width: i.Width, Height: i.Height, Name: i.Name})
	}
}
