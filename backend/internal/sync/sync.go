// Package sync keeps the list of photos the same as in Immich, and in a file
// for the next start.
//
// What it logs is how many photos there are, how long it took and what kind
// of thing went wrong, and nothing of a photo, its month included.
package sync

import (
	"context"
	"errors"
	"io/fs"
	"log/slog"
	"maps"
	"slices"
	"sync/atomic"
	"time"

	"github.com/babarot/minifoto/backend/internal/library"
	"github.com/babarot/minifoto/backend/internal/photo"
)

const (
	// checked is the version of Immich that minifoto was checked with.
	checked = "4.0.1"
	// overlap is how far a search goes back before the time the last one
	// began. It covers a clock of the database that differs from the one of
	// Immich, and a change that took a while to be seen.
	overlap = 5 * time.Minute
	// tooMany changes are not followed month by month: everything is read,
	// but not again before betweenTooMany is over. While Immich takes in a large
	// library, there are as many again and again.
	tooMany        = 5000
	betweenTooMany = 10 * time.Minute
	// After a failure it waits for firstWait, then twice as long each time,
	// up to lastWait. An Immich that is started together with minifoto
	// answers after less than a minute.
	firstWait = 5 * time.Second
	lastWait  = 5 * time.Minute
	// longestWait is for a single month that cannot be read, or whose count
	// is never the one Immich gives.
	longestWait = time.Hour
	// believeEmpty is how long Immich has to say that there are no photos,
	// when there were some.
	believeEmpty = 10 * time.Minute
	// betweenFiles is how often the file is written at most. It is written
	// as a whole.
	betweenFiles = 10 * time.Minute
	// tries is how often a month is read again because it changed here in
	// the meantime.
	tries = 3
)

// Immich is where the photos are. Its errors go into the log, and must hold
// nothing about a photo.
type Immich interface {
	Version(ctx context.Context) (string, error)
	// Now is what the clock of Immich says.
	Now(ctx context.Context) (time.Time, error)
	// Months are the months that have photos, with how many each has.
	Months(ctx context.Context) ([]photo.MonthCount, error)
	// Month is what is in a month, in the order to show it. A photo that is
	// still being taken in may be missing, though it is counted.
	Month(ctx context.Context, m photo.Month) ([]photo.Photo, error)
	// Changes are the photos that changed at since or later. Those that were
	// deleted for good are not among them.
	Changes(ctx context.Context, since time.Time) ([]photo.Change, error)
}

// File keeps the list while minifoto is not running. Its errors go into the
// log as well.
type File interface {
	// Load gives what Save wrote last. The error is fs.ErrNotExist when that
	// never happened.
	Load() (map[photo.Month][]photo.Photo, error)
	Save(ctx context.Context, months map[photo.Month][]photo.Photo) error
}

// Options are what a Syncer is made of.
type Options struct {
	Immich  Immich
	File    File
	Library *library.Library
	Log     *slog.Logger
	// Now and After are the clock, as time.Now and time.After.
	Now   func() time.Time
	After func(time.Duration) <-chan time.Time
	// Every is how long to wait between two looks for changes, and Whole
	// how long until everything is read again.
	Every, Whole time.Duration
}

// Syncer brings what changes in Immich into the library.
type Syncer struct {
	o     Options
	ready atomic.Bool

	// The rest is for the goroutine of Run alone. None of it is in the file:
	// after a start, everything is read.

	// since is where the next search begins, by the clock of Immich. It is
	// zero until everything was read once.
	since time.Time
	// seen is what the last search found. It finds most of that again.
	seen map[change]bool
	// due are the months to read because of a change.
	due map[photo.Month]bool
	// later are the months to read again at some time.
	later map[photo.Month]later
	// tooMany tells that there were more changes than are followed, and
	// wholeAt when everything was read the last time.
	tooMany bool
	wholeAt time.Time
	// emptyAt is when Immich began to say that there are no photos.
	emptyAt time.Time
	// inFile is the content of the file, and savedAt when it was written.
	inFile  content
	savedAt time.Time
	version string
	// said is the last warning of each kind.
	said map[string]string
}

type change struct {
	id      photo.ID
	updated int64
}

// later is a month that could not be read, or that did not hold as many
// photos as Immich counts.
type later struct {
	failed bool
	// count is what Immich counted.
	count int
	at    time.Time
	wait  time.Duration
}

// content stands for what the library holds: the months and their versions.
// It is nil when nothing is known.
type content []string

// New makes a Syncer. It does nothing until Restore and Run.
func New(o Options) *Syncer {
	return &Syncer{
		o: o, seen: map[change]bool{}, due: map[photo.Month]bool{}, later: map[photo.Month]later{}, said: map[string]string{},
	}
}

// Ready tells whether the list was ever read, from Immich or from the file.
// Until then, an empty library does not mean that there are no photos. Ask
// it before reading the library: the other way round, the list may come in
// between.
func (s *Syncer) Ready() bool { return s.ready.Load() }

// Restore puts the list of the file into the library. It is to be called
// before Run. Without a file that is of use, the library stays as it is.
func (s *Syncer) Restore() {
	begun := s.o.Now()
	months, err := s.o.File.Load()
	if errors.Is(err, fs.ErrNotExist) {
		return
	}
	if err != nil {
		s.warn("file", "the file of the list is of no use, and is made again", err)
		return
	}
	loads := make([]library.Load, 0, len(months))
	for m, photos := range months {
		loads = append(loads, library.Load{Month: m, Since: s.o.Library.Mark(m), Photos: photos})
	}
	if len(s.o.Library.Replace(loads)) > 0 {
		return
	}
	s.ready.Store(true)
	var photos int
	s.inFile, photos = s.content()
	s.o.Log.Info("the list was read from its file", "photos", photos, "took", s.o.Now().Sub(begun))
}

// Run keeps the library the same as in Immich until ctx is done.
func (s *Syncer) Run(ctx context.Context) {
	wait := firstWait
	for {
		err := s.look(ctx)
		if ctx.Err() != nil {
			return
		}
		next := s.o.Every
		if err != nil {
			s.warn("immich", "Immich cannot be read", err)
			next, wait = wait, min(2*wait, lastWait)
		} else {
			wait = firstWait
			if s.said["immich"] != "" {
				s.o.Log.Info("Immich can be read again")
			}
			delete(s.said, "immich")
		}
		s.save(ctx)
		select {
		case <-ctx.Done():
			return
		case <-s.o.After(next):
		}
	}
}

// look brings the library up to date once. What it could not finish is in
// the fields of s for the next time.
func (s *Syncer) look(ctx context.Context) error {
	begun := s.o.Now()
	// If Immich cannot tell this time, nobody knows how long it had no photos
	emptyAt := s.emptyAt
	s.emptyAt = time.Time{}
	if err := s.checkVersion(ctx); err != nil {
		return err
	}
	clock, err := s.o.Immich.Now(ctx)
	if err != nil {
		return err
	}
	// Without the changes, the counts still tell something
	var searchFailed error
	if !s.since.IsZero() {
		searchFailed = s.search(ctx, clock)
	}

	// The marks come before the list of months. A month that is added after
	// it was read would be taken away otherwise
	marks := map[photo.Month]library.Mark{}
	for _, m := range s.o.Library.Differing(nil) {
		marks[m] = s.o.Library.Mark(m)
	}
	counts, err := s.o.Immich.Months(ctx)
	if err != nil {
		return err
	}
	s.emptyAt = emptyAt

	age := begun.Sub(s.wholeAt)
	whole := s.wholeAt.IsZero() || age >= s.o.Whole || s.tooMany && age >= betweenTooMany
	if s.tooMany && !whole {
		// No month is read, so wouldEmpty is not asked. Those that Immich
		// lists are taken to have photos
		if len(counts) > 0 {
			s.emptyAt = time.Time{}
		}
		return searchFailed
	}
	before, _ := s.content()
	r := s.read(ctx, begun, s.wanted(begun, whole, counts, marks), counts, marks)
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if s.wouldEmpty(begun, r.loads) {
		return errors.Join(searchFailed, r.stopped)
	}
	s.settle(begun, s.put(ctx, r.loads), counts)
	if ctx.Err() != nil {
		return ctx.Err()
	}

	after, photos := s.content()
	if photos > 0 || r.stopped == nil && !s.anyFailed() {
		s.ready.Store(true)
	}
	if whole && r.stopped == nil {
		s.wholeAt, s.tooMany = s.o.Now(), false
		// Everything that changed before is in what was read, also when the
		// search failed
		s.since = clock.Add(-overlap)
		counted := 0
		for _, c := range counts {
			counted += c.Count
		}
		s.o.Log.Info("all photos were read", "photos", photos, "missing", counted-photos, "took", s.o.Now().Sub(begun))
	} else if !slices.Equal(before, after) {
		s.o.Log.Info("the list changed", "photos", photos, "took", s.o.Now().Sub(begun))
	}
	return errors.Join(searchFailed, r.stopped)
}

func (s *Syncer) checkVersion(ctx context.Context) error {
	// Every time, because Immich can get a new version while minifoto runs
	v, err := s.o.Immich.Version(ctx)
	if err != nil {
		return err
	}
	if v != checked && v != s.version {
		s.o.Log.Warn("Immich has another version than minifoto was checked with", "version", v, "checked", checked)
	}
	s.version = v
	return nil
}

// search looks for what changed. The months it is in and was in are in s.due
// after that, until they are read.
func (s *Syncer) search(ctx context.Context, clock time.Time) error {
	changes, err := s.o.Immich.Changes(ctx, s.since)
	if err != nil {
		return err
	}
	seen, ids := map[change]bool{}, []photo.ID{}
	for _, c := range changes {
		key := change{c.ID, c.Updated.UnixMilli()}
		if !s.seen[key] {
			ids = append(ids, c.ID)
			s.due[c.Month] = true
		}
		seen[key] = true
	}
	// Where a photo was before, Immich does not say
	for _, m := range s.o.Library.MonthsWith(ids) {
		s.due[m] = true
	}
	if len(ids) > tooMany {
		s.tooMany = true
	}
	// Not from the latest change on: after one of all photos at once, every
	// search would find all of them, until another photo changes
	s.seen, s.since = seen, clock.Add(-overlap)
	return nil
}

// wanted are the months to read now.
func (s *Syncer) wanted(now time.Time, whole bool, counts []photo.MonthCount, marks map[photo.Month]library.Mark) map[photo.Month]bool {
	count := byMonth(counts)
	// Those that are gone are not waited for, once they are gone here as well
	maps.DeleteFunc(s.later, func(m photo.Month, _ later) bool {
		_, here := marks[m]
		return count[m] == 0 && !here
	})
	want := map[photo.Month]bool{}
	if whole {
		for m := range count {
			want[m] = true
		}
		for m := range marks {
			want[m] = true
		}
		return want
	}
	maps.Copy(want, s.due)
	for m, l := range s.later {
		if l.failed && !now.Before(l.at) {
			want[m] = true
		}
	}
	for _, m := range s.o.Library.Differing(counts) {
		if l, ok := s.later[m]; !ok || l.count != count[m] || !now.Before(l.at) {
			want[m] = true
		}
	}
	return want
}

func byMonth(counts []photo.MonthCount) map[photo.Month]int {
	count := map[photo.Month]int{}
	for _, c := range counts {
		count[c.Month] += c.Count
	}
	return count
}

type reading struct {
	loads []library.Load
	// stopped is why the rest was not asked for.
	stopped error
}

// read reads the wanted months, the latest first. One after the other: there
// is no hurry, and Immich has pictures to send.
func (s *Syncer) read(ctx context.Context, now time.Time, want map[photo.Month]bool, counts []photo.MonthCount, marks map[photo.Month]library.Mark) reading {
	var r reading
	count := byMonth(counts)
	for _, m := range slices.Backward(slices.Sorted(maps.Keys(want))) {
		if count[m] == 0 {
			// Immich has no such month. One that is here stays due until it
			// is taken away, which wouldEmpty may put off: its change would
			// be forgotten when the month comes back
			if mark, here := marks[m]; here {
				r.loads = append(r.loads, library.Load{Month: m, Since: mark})
			} else {
				delete(s.due, m)
			}
			continue
		}
		mark := s.o.Library.Mark(m)
		photos, err := s.o.Immich.Month(ctx, m)
		if ctx.Err() != nil {
			return r
		}
		if err == nil {
			r.loads = append(r.loads, library.Load{Month: m, Since: mark, Photos: photos})
			continue
		}
		// Is it the month, or Immich? If Immich is gone, asking for each of
		// the others would take until each is out of time
		if _, gone := s.o.Immich.Months(ctx); gone != nil {
			r.stopped = gone
			return r
		}
		s.warn("month", "some photos cannot be read", err)
		s.postpone(now, m, later{failed: true, count: count[m]})
		delete(s.due, m)
	}
	return r
}

// wouldEmpty tells to leave the library as it is, because no photo would be
// left in it. If that is a mistake, it looks as if all were lost, and the
// file goes too. An Immich whose database is being restored has none for a
// while.
func (s *Syncer) wouldEmpty(now time.Time, loads []library.Load) bool {
	left := map[photo.Month]bool{}
	for _, m := range s.o.Library.Differing(nil) {
		left[m] = true
	}
	had := len(left) > 0
	for _, load := range loads {
		if left[load.Month] = true; len(load.Photos) == 0 {
			delete(left, load.Month)
		}
	}
	if !had || len(left) > 0 {
		s.emptyAt = time.Time{}
		return false
	}
	if s.emptyAt.IsZero() {
		s.emptyAt = now
		_, photos := s.content()
		s.o.Log.Warn("Immich says that there are no photos; the list stays for a while", "photos", photos)
	}
	return now.Sub(s.emptyAt) < believeEmpty
}

// put puts the months into the library. Those that changed there meanwhile
// are read again. It gives what went in.
func (s *Syncer) put(ctx context.Context, loads []library.Load) []library.Load {
	for try := 1; ctx.Err() == nil; try++ {
		stale := s.o.Library.Replace(loads)
		if len(stale) == 0 {
			return loads
		}
		loads = slices.DeleteFunc(slices.Clone(loads), func(load library.Load) bool { return slices.Contains(stale, load.Month) })
		for _, m := range stale {
			mark := s.o.Library.Mark(m)
			if try < tries {
				if photos, err := s.o.Immich.Month(ctx, m); err == nil {
					loads = append(loads, library.Load{Month: m, Since: mark, Photos: photos})
					continue
				}
			}
			s.due[m] = true
		}
	}
	return nil
}

// settle notes which of the months that were read have to be read again.
func (s *Syncer) settle(now time.Time, loads []library.Load, counts []photo.MonthCount) {
	count, differing := byMonth(counts), s.o.Library.Differing(counts)
	for _, load := range loads {
		if slices.Contains(differing, load.Month) {
			s.postpone(now, load.Month, later{count: count[load.Month]})
		} else {
			delete(s.later, load.Month)
		}
		delete(s.due, load.Month)
	}
	if !s.anyFailed() {
		delete(s.said, "month")
	}
}

func (s *Syncer) anyFailed() bool {
	for _, l := range s.later {
		if l.failed {
			return true
		}
	}
	return false
}

// postpone waits twice as long as the last time when nothing is new: a file
// that Immich cannot read is counted forever and never given. A change is
// something new, so the month has to be in s.due still.
func (s *Syncer) postpone(now time.Time, m photo.Month, l later) {
	l.wait = s.o.Every
	if last, ok := s.later[m]; ok && last.count == l.count && !s.due[m] {
		l.wait = min(2*last.wait, longestWait)
	}
	l.at = now.Add(l.wait)
	s.later[m] = l
}

// content gives what the library holds, and how many photos.
func (s *Syncer) content() (content, int) {
	c, photos := content{}, 0
	all, _ := library.ParseView("library")
	for _, b := range s.o.Library.Skeleton(all) {
		c, photos = append(c, string(b.Month)+" "+b.Version), photos+len(b.Ratios)
	}
	return c, photos
}

// save writes the file, if there is something new and not too often.
func (s *Syncer) save(ctx context.Context) {
	now := s.o.Now()
	if !s.Ready() || !s.savedAt.IsZero() && now.Sub(s.savedAt) < betweenFiles {
		return
	}
	// Before the photos are taken: what comes in between is written twice
	// then, and not never
	c, _ := s.content()
	if s.inFile != nil && slices.Equal(c, s.inFile) {
		return
	}
	s.savedAt = now
	err := s.o.File.Save(ctx, s.o.Library.Photos())
	if ctx.Err() != nil {
		return
	}
	if err != nil {
		s.warn("file", "the list cannot be written to its file", err)
		return
	}
	s.inFile = c
	delete(s.said, "file")
}

// warn logs a failure, but not the same one again and again.
func (s *Syncer) warn(kind, message string, err error) {
	if text := message + err.Error(); s.said[kind] != text {
		s.said[kind] = text
		s.o.Log.Warn(message, "error", err)
	}
}
