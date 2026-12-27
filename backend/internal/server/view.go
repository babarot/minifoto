package server

import (
	"net/http"

	"github.com/babarot/minifoto/backend/internal/library"
	"github.com/babarot/minifoto/backend/internal/photo"
)

// skeleton answers with what a view has. It is not kept by the browser: it is
// how the UI finds out what changed.
func (s *Server) skeleton(w http.ResponseWriter, r *http.Request) {
	view, ok := library.ParseView(r.PathValue("key"))
	if !ok {
		s.fail(w, r, http.StatusNotFound, NoSuchView)
		return
	}
	// Ready is asked before the library is read, as Options says
	a := Skeleton{Ready: s.ready(), Pictures: s.thumbnailVersion, Months: []SkeletonMonth{}}
	if a.Ready {
		for _, b := range s.library.Skeleton(view) {
			m := SkeletonMonth{Month: string(b.Month), Version: b.Version, Days: make([][2]int, len(b.Days)), Ratios: b.Ratios}
			for i, d := range b.Days {
				m.Days[i] = [2]int{d.Day, d.Count}
			}
			a.Months = append(a.Months, m)
		}
	}
	s.answer(w, r, http.StatusOK, a)
}

// month answers with the photos of a month, if the version asked for is the
// one it has now. The browser keeps that for a year, so another version gets
// nothing, not even what is there instead.
func (s *Server) month(w http.ResponseWriter, r *http.Request) {
	view, ok := library.ParseView(r.PathValue("key"))
	if !ok {
		s.fail(w, r, http.StatusNotFound, NoSuchView)
		return
	}
	photos, ok := s.library.Month(view, photo.Month(r.PathValue("month")), r.URL.Query().Get("v"))
	if !ok {
		s.fail(w, r, http.StatusConflict, OldVersion)
		return
	}
	n := len(photos)
	a := Month{
		IDs: make([]string, n), Taken: make([]int64, n), Ratios: make([]float64, n), Thumbhashes: make([]string, n),
		Loved: make([]bool, n), Videos: make([]bool, n), Lengths: make([]int64, n), Cities: make([]string, n),
	}
	for i, p := range photos {
		a.IDs[i], a.Taken[i], a.Ratios[i], a.Thumbhashes[i] = string(p.ID), p.Local.UnixMilli(), p.Ratio, p.Thumbhash
		a.Loved[i], a.Videos[i], a.Lengths[i], a.Cities[i] = p.Loved, p.Video, p.Length.Milliseconds(), p.City
	}
	w.Header().Set("Cache-Control", forever)
	s.answer(w, r, http.StatusOK, a)
}
