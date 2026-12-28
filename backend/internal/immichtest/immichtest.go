// Package immichtest is a made-up Immich for tests. It answers what minifoto
// asks of the real one, version 4.0.1, in the same shapes and with the same
// oddities, about photos that exist nowhere.
//
// It refuses with 501 what it was not taught. If it answered anyway, a test
// could pass on something the real one does not do.
package immichtest

import (
	"cmp"
	"math"
	"net/http"
	"net/http/httptest"
	"slices"
	"sync"
	"time"
)

const (
	// Key is the API key it wants. It opens nothing else.
	Key = "a-made-up-key-that-opens-nothing"
	// Owner is the user all photos belong to.
	Owner = "0000abcd-0000-4000-8000-00000000abcd"
)

// Photo is what Immich knows of a photo. It is not photo.Photo on purpose: a
// mistake in turning one into the other would not be seen if they were the
// same.
type Photo struct {
	// ID is a UUID of version 4, in small letters.
	ID       string
	FileName string
	// File is what is in it, or nothing for a file made up to go with its
	// name.
	File string
	// Taken is the moment it was taken, and Offset what the clock on the
	// wall was ahead of UTC.
	Taken          time.Time
	Offset         time.Duration
	Added, Updated time.Time
	// Width and Height are zero when they are not known.
	Width, Height int
	Video         bool
	// Length is for videos, and for pictures that move.
	Length   time.Duration
	Favorite bool
	City     string
	Located  bool
	Lat, Lon float64
	// Edited is a photo that was turned on its side in Immich. Width and
	// Height are those after that.
	Edited            bool
	Trashed, Archived bool
	// Unread is a photo whose file was not read yet. It counts in its month
	// and is not among what the month holds.
	Unread bool
	// NoThumbnail is a photo whose pictures are not made yet.
	NoThumbnail bool
}

// Options say what an Immich starts with.
type Options struct {
	Photos []Photo
	// Now is its clock. It is time.Now if nothing is given.
	Now func() time.Time
}

// Immich is a server on this machine.
type Immich struct {
	srv *httptest.Server
	now func() time.Time

	mu      sync.Mutex
	stopped bool
	// answering counts the requests that are not over.
	answering int
	photos    map[string]Photo
	// sorted is made when it is asked for, and nil after a change.
	sorted *sorted
}

// sorted has the photos in the orders Immich gives them in.
type sorted struct {
	// search is every photo, the latest first.
	search []*Photo
	// months has what the timeline shows, by the first day of the month.
	months map[string][]*Photo
}

// Start starts an Immich. It takes no *testing.T, because the server of the
// browser tests uses it as well.
func Start(o Options) *Immich {
	f := &Immich{now: o.Now, photos: make(map[string]Photo, len(o.Photos))}
	if f.now == nil {
		f.now = time.Now
	}
	for _, p := range o.Photos {
		f.photos[p.ID] = p
	}
	f.srv = httptest.NewServer(f.handler())
	return f
}

// URL is where it answers, without a trailing slash.
func (f *Immich) URL() string { return f.srv.URL }

// Close ends it.
func (f *Immich) Close() { f.srv.Close() }

// Stop makes it drop every connection without an answer, until Resume. Its
// URL stays the same.
func (f *Immich) Stop() { f.setStopped(true) }

// Resume makes it answer again.
func (f *Immich) Resume() { f.setStopped(false) }

// Answering tells how many requests it has not answered to the end.
func (f *Immich) Answering() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.answering
}

func (f *Immich) count(by int) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.answering += by
}

func (f *Immich) setStopped(v bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.stopped = v
}

// Add adds a photo, or puts it in the place of the one with the same ID. It
// was updated now, and added now unless it says when.
//
// Immich takes in a file in steps. Add a photo that is Unread and has
// NoThumbnail, with the date of the file, and Change it to what the file
// says.
func (f *Immich) Add(p Photo) {
	f.mu.Lock()
	defer f.mu.Unlock()
	p.Updated = f.now()
	if p.Added.IsZero() {
		p.Added = p.Updated
	}
	f.photos[p.ID], f.sorted = p, nil
}

// Change changes a photo, which is updated by that. It panics when there is
// none with the ID.
func (f *Immich) Change(id string, change func(*Photo)) {
	f.mu.Lock()
	defer f.mu.Unlock()
	p, ok := f.photos[id]
	if !ok {
		panic("immichtest: no photo " + id)
	}
	change(&p)
	p.ID, p.Updated = id, f.now()
	f.photos[id], f.sorted = p, nil
}

// Trash moves a photo to the trash.
func (f *Immich) Trash(id string) { f.Change(id, func(p *Photo) { p.Trashed = true }) }

// Delete takes a photo away for good. No search finds it after that.
func (f *Immich) Delete(id string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	delete(f.photos, id)
	f.sorted = nil
}

// local is the time on the wall, written as if it were UTC.
func (p *Photo) local() time.Time { return p.Taken.Add(p.Offset).UTC() }

// day is the first moment of the day on the wall.
func (p *Photo) day() time.Time { return p.local().Truncate(24 * time.Hour) }

// searchOrder tells whether the photo comes before (-1) or after (1) one
// that was taken at a moment and has an ID.
func (p *Photo) searchOrder(taken time.Time, id string) int {
	return cmp.Or(taken.Compare(p.Taken), cmp.Compare(id, p.ID))
}

func (p *Photo) month() string { return p.local().Format("2006-01") + "-01" }

func (p *Photo) ratio() float64 {
	if p.Width == 0 || p.Height == 0 {
		return 1
	}
	return math.Round(float64(p.Width)/float64(p.Height)*1000) / 1000
}

// view gives the photos in order. Nobody changes what it gives.
func (f *Immich) view() *sorted {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.sorted != nil {
		return f.sorted
	}
	s := &sorted{search: make([]*Photo, 0, len(f.photos)), months: map[string][]*Photo{}}
	for _, p := range f.photos {
		s.search = append(s.search, &p)
		if !p.Trashed && !p.Archived {
			m := p.month()
			s.months[m] = append(s.months[m], &p)
		}
	}
	slices.SortFunc(s.search, func(a, b *Photo) int { return a.searchOrder(b.Taken, b.ID) })
	for _, m := range s.months {
		slices.SortFunc(m, func(a, b *Photo) int {
			return cmp.Or(
				b.day().Compare(a.day()),
				b.Taken.Compare(a.Taken),
				cmp.Compare(b.FileName, a.FileName),
			)
		})
	}
	f.sorted = s
	return s
}

func (f *Immich) photo(id string) (Photo, bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	p, ok := f.photos[id]
	return p, ok
}

func (f *Immich) isStopped() bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.stopped
}

// handler does what holds for every request.
func (f *Immich) handler() http.Handler {
	open := http.NewServeMux()
	open.HandleFunc("GET /api/server/version", f.version)
	keyed := http.NewServeMux()
	open.Handle("/", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("x-api-key") != Key {
			fail(w, http.StatusUnauthorized, "Invalid API key")
			return
		}
		keyed.ServeHTTP(w, r)
	}))
	keyed.HandleFunc("GET /api/timeline/buckets", f.buckets)
	keyed.HandleFunc("GET /api/timeline/bucket", f.bucket)
	keyed.HandleFunc("POST /api/search/metadata", f.search)
	keyed.HandleFunc("GET /api/assets/{id}", f.asset)
	keyed.HandleFunc("GET /api/assets/{id}/thumbnail", f.thumbnail)
	keyed.HandleFunc("GET /api/assets/{id}/original", f.original)
	keyed.HandleFunc("GET /api/assets/{id}/video/playback", f.playback)
	keyed.HandleFunc("/", func(w http.ResponseWriter, _ *http.Request) { unknown(w, "this path") })
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.count(1)
		defer f.count(-1)
		if f.isStopped() {
			panic(http.ErrAbortHandler)
		}
		w.Header().Set("Date", f.now().UTC().Format(http.TimeFormat))
		open.ServeHTTP(w, r)
	})
}
