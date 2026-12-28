package sync_test

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	gosync "sync"
	"testing"
	"time"

	"github.com/babarot/minifoto/backend/internal/config"
	"github.com/babarot/minifoto/backend/internal/immich"
	"github.com/babarot/minifoto/backend/internal/immichtest"
	"github.com/babarot/minifoto/backend/internal/library"
	"github.com/babarot/minifoto/backend/internal/photo"
	"github.com/babarot/minifoto/backend/internal/store"
	"github.com/babarot/minifoto/backend/internal/sync"
)

type months = map[photo.Month][]photo.Photo

// clock moves only when a test says so.
type clock struct {
	mu    gosync.Mutex
	now   time.Time
	waits chan time.Duration
	fire  chan time.Time
}

func (c *clock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.now
}

func (c *clock) pass(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.now = c.now.Add(d)
}

func (c *clock) After(d time.Duration) <-chan time.Time {
	c.waits <- d
	return c.fire
}

// between is an Immich where a test can have a say in what is asked.
type between struct {
	*immich.Client
	mu      gosync.Mutex
	asked   map[string]int
	version string
	months  func([]photo.MonthCount, error) ([]photo.MonthCount, error)
	month   func(context.Context, photo.Month) error
	read    func(photo.Month, []photo.Photo) []photo.Photo
	changes func([]photo.Change, error) ([]photo.Change, error)
	found   int
}

func (b *between) count(what string) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.asked[what]++
}

// took gives how often something was asked since the last time.
func (b *between) took(what string) int {
	b.mu.Lock()
	defer b.mu.Unlock()
	n := b.asked[what]
	b.asked[what] = 0
	return n
}

func (b *between) Version(ctx context.Context) (string, error) {
	v, err := b.Client.Version(ctx)
	if err == nil && b.version != "" {
		v = b.version
	}
	return v, err
}

func (b *between) Months(ctx context.Context) ([]photo.MonthCount, error) {
	b.count("months")
	counts, err := b.Client.Months(ctx)
	if b.months != nil {
		return b.months(counts, err)
	}
	return counts, err
}

func (b *between) Month(ctx context.Context, m photo.Month) ([]photo.Photo, error) {
	b.count("month")
	b.count(string(m))
	if b.month != nil {
		if err := b.month(ctx, m); err != nil {
			return nil, err
		}
	}
	photos, err := b.Client.Month(ctx, m)
	if err == nil && b.read != nil {
		photos = b.read(m, photos)
	}
	return photos, err
}

func (b *between) Changes(ctx context.Context, since time.Time) ([]photo.Change, error) {
	b.count("changes")
	changes, err := b.Client.Changes(ctx, since)
	if b.changes != nil {
		changes, err = b.changes(changes, err)
	}
	b.found = len(changes)
	return changes, err
}

// world is an Immich, and a minifoto that reads from it.
type world struct {
	t       *testing.T
	fake    *immichtest.Immich
	immich  *between
	clock   *clock
	dir     string
	library *library.Library
	syncer  *sync.Syncer
	log     *bytes.Buffer
	stop    func()
}

func start(t *testing.T, photos ...immichtest.Photo) *world {
	t.Helper()
	w := &world{t: t, dir: t.TempDir(), log: &bytes.Buffer{}, stop: func() {}}
	w.clock = &clock{now: time.Date(2032, 1, 1, 0, 0, 0, 0, time.UTC), waits: make(chan time.Duration, 1), fire: make(chan time.Time)}
	// The clock of Immich is hours away from that of minifoto
	w.fake = immichtest.Start(immichtest.Options{Photos: photos, Now: func() time.Time { return w.clock.Now().Add(-7 * time.Hour) }})
	t.Cleanup(w.fake.Close)
	client, err := immich.New(w.fake.URL(), config.NewSecret(immichtest.Key))
	if err != nil {
		t.Fatal(err)
	}
	w.immich = &between{Client: client, asked: map[string]int{}}
	t.Cleanup(func() { w.stop() })
	w.build()
	return w
}

// build makes a minifoto that has only the file of the one before.
func (w *world) build() {
	w.t.Helper()
	w.stop()
	file, err := store.NewList(w.dir)
	if err != nil {
		w.t.Fatal(err)
	}
	w.library = library.New("1")
	w.syncer = sync.New(sync.Options{
		Immich: w.immich, File: file, Library: w.library, Log: slog.New(slog.NewTextHandler(w.log, nil)),
		Now: w.clock.Now, After: w.clock.After, Every: time.Minute, Whole: 24 * time.Hour,
	})
	w.syncer.Restore()
}

// run starts it, and gives what it waits for after its first look.
func (w *world) run() time.Duration {
	w.t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		w.syncer.Run(ctx)
	}()
	w.stop = func() {
		cancel()
		<-done
		select {
		case <-w.clock.waits:
		default:
		}
		w.stop = func() {}
	}
	return w.wait()
}

func (w *world) wait() time.Duration {
	w.t.Helper()
	select {
	case d := <-w.clock.waits:
		return d
	case <-time.After(30 * time.Second):
		w.t.Fatal("it does not come to an end")
		return 0
	}
}

// next lets d pass, and gives what it waits for after the next look.
func (w *world) next(d time.Duration) time.Duration {
	w.t.Helper()
	w.clock.pass(d)
	w.clock.fire <- w.clock.Now()
	return w.wait()
}

func (w *world) minute() {
	w.t.Helper()
	if d := w.next(time.Minute); d != time.Minute {
		w.t.Fatalf("it waits for %v", d)
	}
}

// there is what Immich has.
func (w *world) there() months {
	w.t.Helper()
	counts, err := w.immich.Client.Months(w.t.Context())
	if err != nil {
		w.t.Fatal(err)
	}
	all := months{}
	for _, c := range counts {
		photos, err := w.immich.Client.Month(w.t.Context(), c.Month)
		if err != nil {
			w.t.Fatal(err)
		}
		if len(photos) > 0 {
			all[c.Month] = photos
		}
	}
	return all
}

func (w *world) holds(when string, want months) {
	w.t.Helper()
	if got := w.library.Photos(); !maps.EqualFunc(got, want, slices.Equal) {
		w.t.Errorf("%s: the library has %v, want %v", when, sizes(got), sizes(want))
	}
}

func (w *world) same(when string) {
	w.t.Helper()
	w.holds(when, w.there())
}

func sizes(m months) string {
	s := []string{}
	for _, name := range slices.Sorted(maps.Keys(m)) {
		s = append(s, fmt.Sprintf("%s:%d", name, len(m[name])))
	}
	return strings.Join(s, " ")
}

func id(n int) string { return fmt.Sprintf("%08x-0000-4000-8000-%012x", n, n) }

func at(n int, year int, month time.Month, day int) immichtest.Photo {
	taken := time.Date(year, month, day, 12, 0, 0, 0, time.UTC)
	return immichtest.Photo{
		ID: id(n), FileName: fmt.Sprintf("made-up-%d.jpg", n), Taken: taken, Added: taken, Updated: taken,
		Width: 3000, Height: 2000, City: "Zelbury", Located: true, Lat: -46, Lon: -125.5,
	}
}

func few() []immichtest.Photo {
	return []immichtest.Photo{at(1, 2031, 4, 1), at(2, 2031, 4, 2), at(3, 2031, 3, 1), at(4, 2031, 2, 1)}
}

const (
	april    photo.Month = "2031-04"
	march    photo.Month = "2031-03"
	february photo.Month = "2031-02"
)

func TestChangesArrive(t *testing.T) {
	w := start(t, immichtest.Photos(immichtest.Ordinary)...)
	w.run()
	w.same("at first")
	for _, step := range []struct {
		what   string
		change func()
	}{
		{"nothing", func() {}},
		{"a new photo", func() { w.fake.Add(at(9001, 2031, 4, 1)) }},
		{"loved", func() { w.fake.Change(id(5), func(p *immichtest.Photo) { p.Favorite = !p.Favorite }) }},
		{"to another month", func() {
			w.fake.Change(id(6), func(p *immichtest.Photo) { p.Taken = time.Date(2029, 5, 5, 0, 0, 0, 0, time.UTC) })
		}},
		{"to the trash", func() { w.fake.Trash(id(7)) }},
		{"out of the trash", func() { w.fake.Change(id(7), func(p *immichtest.Photo) { p.Trashed = false }) }},
		{"to the archive", func() { w.fake.Change(id(8), func(p *immichtest.Photo) { p.Archived = true }) }},
		{"deleted for good", func() { w.fake.Delete(id(9)) }},
		{"the last of a month", func() { w.fake.Delete(id(9001)) }},
	} {
		step.change()
		w.minute()
		w.same(step.what)
	}
}

func TestAPhotoThatIsTakenIn(t *testing.T) {
	w := start(t, few()...)
	w.run()
	p := at(5, 2031, 4, 9)
	p.Unread, p.NoThumbnail = true, true
	w.fake.Add(p)
	w.minute()
	w.fake.Change(id(5), func(p *immichtest.Photo) {
		p.Taken, p.Unread, p.NoThumbnail = time.Date(2030, 7, 7, 0, 0, 0, 0, time.UTC), false, false
	})
	w.minute()
	w.same("when it was read")
	if len(w.library.Photos()["2030-07"]) != 1 {
		t.Error("it is not in its month")
	}
}

func TestStartingWhileImmichIsDown(t *testing.T) {
	w := start(t, immichtest.Photos(immichtest.Ordinary)...)
	w.run()
	before := w.there()
	w.fake.Stop()
	w.build()
	if !w.syncer.Ready() {
		t.Error("the list of the file does not count")
	}
	w.holds("from the file", before)
	if d := w.run(); d != 5*time.Second {
		t.Errorf("it waits for %v", d)
	}
	w.holds("while Immich is down", before)
	w.fake.Add(at(9001, 2031, 4, 1))
	w.fake.Trash(id(1))
	w.fake.Delete(id(2))
	w.fake.Resume()
	if d := w.next(5 * time.Second); d != time.Minute {
		t.Errorf("it waits for %v", d)
	}
	w.same("when Immich is back")
}

func TestReady(t *testing.T) {
	t.Run("nothing was ever read", func(t *testing.T) {
		w := start(t, few()...)
		w.fake.Stop()
		w.run()
		if w.syncer.Ready() {
			t.Error("ready before anything was read")
		}
		w.fake.Resume()
		w.next(5 * time.Second)
		if !w.syncer.Ready() {
			t.Error("not ready")
		}
		w.same("when Immich is back")
	})
	t.Run("no photos", func(t *testing.T) {
		w := start(t)
		w.run()
		if !w.syncer.Ready() {
			t.Error("not ready")
		}
		w.fake.Stop()
		w.build()
		if !w.syncer.Ready() {
			t.Error("the file does not say that there were none")
		}
	})
	t.Run("no month can be read", func(t *testing.T) {
		w := start(t, few()...)
		w.immich.month = func(context.Context, photo.Month) error { return errors.New("made up") }
		w.run()
		if w.syncer.Ready() {
			t.Error("ready without a photo, though there are some")
		}
		w.immich.month = nil
		w.minute()
		if !w.syncer.Ready() {
			t.Error("not ready")
		}
		w.same("when they can")
	})
}

func TestReadyWhenWhatCouldNotBeReadIsGone(t *testing.T) {
	w := start(t, at(1, 2031, 4, 1))
	w.immich.month = func(context.Context, photo.Month) error { return errors.New("made up") }
	w.run()
	w.fake.Delete(id(1))
	w.minute()
	if !w.syncer.Ready() {
		t.Error("not ready, though there are no photos")
	}
}

func TestAChangeIsReadOnce(t *testing.T) {
	w := start(t, few()...)
	w.run()
	w.fake.Change(id(3), func(p *immichtest.Photo) { p.Favorite = true })
	w.minute()
	w.immich.took("month")
	w.minute()
	w.minute()
	if n := w.immich.took("month"); n != 0 || w.immich.found != 1 {
		t.Errorf("read %d months again for the %d changes it had", n, w.immich.found)
	}
}

func TestNoPhotosAreBelievedLater(t *testing.T) {
	none := func([]photo.MonthCount, error) ([]photo.MonthCount, error) { return nil, nil }
	empty := func(photo.Month, []photo.Photo) []photo.Photo { return nil }
	for name, set := range map[string]func(*between, bool){
		"no months": func(b *between, on bool) {
			if b.months = nil; on {
				b.months = none
			}
		},
		"nothing in the months": func(b *between, on bool) {
			if b.read = nil; on {
				b.read = empty
			}
		},
	} {
		t.Run(name, func(t *testing.T) {
			w := start(t, few()...)
			w.run()
			w.build() // So that everything is read
			all := w.there()
			set(w.immich, true)
			w.run()
			for range 5 {
				w.minute()
			}
			w.holds("for a while", all)
			set(w.immich, false)
			w.minute()
			w.build()
			set(w.immich, true)
			w.run()
			for i := range 9 {
				w.minute()
				w.holds(fmt.Sprintf("after %d minutes", i+1), all)
			}
			w.minute()
			w.holds("after ten minutes", months{})
			if !w.syncer.Ready() {
				t.Error("not ready")
			}
			set(w.immich, false)
			w.next(24 * time.Hour)
			w.same("when there are some again")
		})
	}
}

// TestNoPhotosCountFromTheStart has some photos come back in between.
func TestNoPhotosCountFromTheStart(t *testing.T) {
	w := start(t, few()...)
	w.run()
	all := w.there()
	for range 2 {
		w.immich.months = func([]photo.MonthCount, error) ([]photo.MonthCount, error) { return nil, nil }
		for range 9 {
			w.minute()
		}
		w.holds("while there are none", all)
		w.immich.months = nil
		w.minute()
	}
	w.same("in the end")
}

// TestNoPhotosBeforeAndAfterAnOutage has Immich say it twice, and nothing in
// between: that it was so all the time, nobody knows.
func TestNoPhotosBeforeAndAfterAnOutage(t *testing.T) {
	w := start(t, few()...)
	w.run()
	all := w.there()
	w.immich.months = func(_ []photo.MonthCount, err error) ([]photo.MonthCount, error) { return nil, err }
	w.minute()
	w.fake.Stop()
	w.next(time.Minute)
	w.fake.Resume()
	w.next(20 * time.Minute)
	w.holds("right after the outage", all)
	for range 10 {
		w.minute()
	}
	w.holds("ten minutes later", months{})
}

// TestNoPhotosWithSomethingInBetween has one look in the middle go another
// way. The ten minutes begin again, unless there still were no photos.
func TestNoPhotosWithSomethingInBetween(t *testing.T) {
	bad := errors.New("made up")
	noMonths := func(_ []photo.MonthCount, err error) ([]photo.MonthCount, error) { return nil, err }
	for name, tt := range map[string]struct {
		between func(*world)
		again   bool
	}{
		"the months cannot be listed": {func(w *world) {
			w.immich.months = func([]photo.MonthCount, error) ([]photo.MonthCount, error) { return nil, bad }
		}, true},
		"a month cannot be read": {func(w *world) {
			w.immich.months = nil
			w.immich.month = func(_ context.Context, m photo.Month) error {
				if m == march {
					return bad
				}
				return nil
			}
		}, true},
		"Immich stops half way": {func(w *world) {
			w.immich.months = nil
			w.immich.month = func(_ context.Context, m photo.Month) error {
				if m == march {
					w.fake.Stop()
				}
				return nil
			}
		}, true},
		"the search fails": {func(w *world) {
			w.immich.changes = func([]photo.Change, error) ([]photo.Change, error) { return nil, bad }
		}, false},
	} {
		t.Run(name, func(t *testing.T) {
			w := start(t, few()...)
			w.run()
			// So that every look reads everything
			w.clock.pass(24 * time.Hour)
			all := w.there()
			w.immich.months = noMonths
			for range 5 {
				w.minute()
			}
			tt.between(w)
			w.next(time.Minute)
			w.immich.months, w.immich.month, w.immich.changes = noMonths, nil, nil
			w.fake.Resume()
			left := 4
			if tt.again {
				left = 10
			}
			for range left {
				w.minute()
				w.holds("before ten minutes", all)
			}
			w.minute()
			w.holds("after ten minutes", months{})
		})
	}
}

// TestNoPhotosAndManyChanges has too many changes to read them at once, so
// that for a while no month is read.
func TestNoPhotosAndManyChanges(t *testing.T) {
	noMonths := func(_ []photo.MonthCount, err error) ([]photo.MonthCount, error) { return nil, err }
	for name, back := range map[string]bool{"photos in between": true, "none all the time": false} {
		t.Run(name, func(t *testing.T) {
			w := start(t, many(5100)...)
			w.run()
			all := w.library.Photos()
			w.immich.months = noMonths
			w.minute()
			for i := range 5001 {
				w.fake.Change(id(i+1), func(p *immichtest.Photo) { p.Favorite = !p.Favorite })
			}
			if back {
				w.immich.months = nil
			}
			for range 8 {
				w.minute()
			}
			w.immich.months = noMonths
			w.minute()
			w.holds("the ninth minute after the first", all)
			w.minute()
			if back {
				w.holds("the second minute in a row", all)
				w.immich.months = nil
				w.minute()
				w.same("when they are back")
			} else {
				w.holds("after ten minutes", months{})
			}
		})
	}
}

// TestTheFirstSearch comes only after everything was read: what changed
// before would be missed.
func TestTheFirstSearch(t *testing.T) {
	w := start(t, few()...)
	w.run()
	w.build()
	w.immich.took("changes")
	w.immich.month = func(context.Context, photo.Month) error { w.fake.Stop(); return nil }
	w.run()
	w.immich.month = nil
	w.fake.Resume()
	w.immich.months = func(_ []photo.MonthCount, err error) ([]photo.MonthCount, error) { return nil, err }
	w.next(5 * time.Second)
	w.minute()
	w.immich.months = nil
	w.minute()
	if n := w.immich.took("changes"); n != 0 {
		t.Errorf("%d searches before everything was read", n)
	}
	w.minute()
	if n := w.immich.took("changes"); n != 1 {
		t.Errorf("%d searches after everything was read, want 1", n)
	}
}

func TestHowLongItWaits(t *testing.T) {
	w := start(t, few()...)
	w.fake.Stop()
	d := w.run()
	for i, want := range []time.Duration{5, 10, 20, 40, 80, 160, 300, 300, 300} {
		if d != want*time.Second {
			t.Errorf("after failure %d: %v, want %v", i+1, d, want*time.Second)
		}
		d = w.next(d)
	}
	w.fake.Resume()
	if d := w.next(d); d != time.Minute {
		t.Errorf("after it went well: %v", d)
	}
	w.fake.Stop()
	if d := w.next(time.Minute); d != 5*time.Second {
		t.Errorf("after the next failure: %v", d)
	}
	if n := strings.Count(w.log.String(), "cannot be read"); n != 2 {
		t.Errorf("%d warnings, want one each time it went down:\n%s", n, w.log)
	}
}

func TestAMonthThatCannotBeRead(t *testing.T) {
	w := start(t, few()...)
	w.run()
	w.build()
	old := w.there()
	w.fake.Add(at(5, 2031, 3, 5))
	w.fake.Add(at(6, 2031, 2, 5))
	w.immich.month = func(_ context.Context, m photo.Month) error {
		if m == march {
			return errors.New("made up")
		}
		return nil
	}
	w.run()
	want := w.there()
	want[march] = old[march]
	w.holds("all but one", want)
	w.minute()
	w.minute() // It is asked for again after one minute, and after two more
	w.immich.month = nil
	w.minute()
	w.minute()
	w.same("when it can")
}

func TestImmichStopsHalfWay(t *testing.T) {
	w := start(t, few()...)
	w.run()
	w.build()
	old := w.there()
	w.fake.Add(at(5, 2031, 4, 5))
	w.fake.Add(at(6, 2031, 2, 5))
	fresh := w.there()
	w.immich.month = func(_ context.Context, m photo.Month) error {
		if m == march {
			w.fake.Stop()
		}
		return nil
	}
	w.immich.took("month")
	if d := w.run(); d != 5*time.Second {
		t.Errorf("it waits for %v", d)
	}
	if n := w.immich.took("month"); n != 2 {
		t.Errorf("it asked for %d months, want 2", n)
	}
	w.holds("half way", months{april: fresh[april], march: old[march], february: old[february]})
	w.immich.month = nil
	w.fake.Resume()
	w.next(5 * time.Second)
	if n := w.immich.took("month"); n != 3 {
		t.Errorf("it read %d months, want all 3", n)
	}
	w.same("when Immich is back")
}

// TestAChangeIsNotForgotten has Immich go between telling of a change and
// giving the month.
func TestAChangeIsNotForgotten(t *testing.T) {
	w := start(t, few()...)
	w.run()
	w.minute()
	w.fake.Change(id(3), func(p *immichtest.Photo) { p.Favorite = true })
	w.immich.month = func(context.Context, photo.Month) error { w.fake.Stop(); return nil }
	w.next(time.Minute)
	w.immich.month = nil
	w.fake.Resume()
	// Long after the search would find it
	w.next(time.Hour)
	w.same("when Immich is back")
}

// TestAChangeWhileThereAreNoPhotos has Immich tell of a change, and give no
// photos before the month of it was read. The list stays as it was then, so
// the change is still to come.
func TestAChangeWhileThereAreNoPhotos(t *testing.T) {
	noMonths := func(_ []photo.MonthCount, err error) ([]photo.MonthCount, error) { return nil, err }
	for name, spoil := range map[string]func(*world){
		"no months":             func(w *world) { w.immich.months = noMonths },
		"nothing in the months": func(w *world) { w.immich.read = func(photo.Month, []photo.Photo) []photo.Photo { return nil } },
		"no months, after the month could not be read": func(w *world) {
			w.immich.month = func(context.Context, photo.Month) error { return errors.New("made up") }
			w.minute()
			w.immich.month, w.immich.months = nil, noMonths
		},
	} {
		t.Run(name, func(t *testing.T) {
			w := start(t, at(1, 2031, 4, 1), at(2, 2031, 4, 2))
			w.run()
			w.minute()
			old := w.there()
			w.fake.Change(id(1), func(p *immichtest.Photo) { p.Favorite = true })
			spoil(w)
			w.minute()
			w.holds("while there are none", old)
			w.immich.months, w.immich.read = nil, nil
			w.minute()
			w.same("when they are back")
		})
	}
}

// TestAChangeBeforeAllAreGone has the photos stay away, until it is believed.
// After that, the month that could not be read is not waited for any more.
func TestAChangeBeforeAllAreGone(t *testing.T) {
	w := start(t, few()...)
	w.run()
	w.minute()
	w.fake.Change(id(3), func(p *immichtest.Photo) { p.Favorite = true })
	w.immich.month = func(context.Context, photo.Month) error { return errors.New("made up") }
	w.minute()
	w.fake.Change(id(4), func(p *immichtest.Photo) { p.Favorite = true })
	w.immich.months = func(_ []photo.MonthCount, err error) ([]photo.MonthCount, error) { return nil, err }
	for range 11 {
		w.minute()
	}
	w.holds("after ten minutes", months{})
	logged := w.log.Len()
	for range 5 {
		w.minute()
	}
	if more := w.log.String()[logged:]; more != "" {
		t.Errorf("it still logs %s", more)
	}
	// A failure is told once, until all could be read. That it is told again
	// shows that none was left from before
	w.immich.months = nil
	w.minute()
	if more := w.log.String()[logged:]; !strings.Contains(more, "some photos cannot be read") {
		t.Errorf("a new failure is not told: %q", more)
	}
	w.immich.month = nil
	w.minute()
	w.same("when they are back")
}

// TestAChangeOfAMonthThatKeepsChanging has the month change here each time it
// is read, until the look gives up on it. The change was found by the search,
// or only by reading everything.
func TestAChangeOfAMonthThatKeepsChanging(t *testing.T) {
	for name, wait := range map[string]time.Duration{"found": time.Minute, "not found": 24 * time.Hour} {
		t.Run(name, func(t *testing.T) {
			w := start(t, few()...)
			w.run()
			w.minute()
			w.fake.Change(id(3), func(p *immichtest.Photo) { p.Favorite = true })
			if name == "not found" {
				w.immich.changes = func([]photo.Change, error) ([]photo.Change, error) { return nil, nil }
			}
			w.immich.month = func(_ context.Context, m photo.Month) error {
				w.library.Replace([]library.Load{{Month: m, Since: w.library.Mark(m), Photos: w.library.Photos()[m]}})
				return nil
			}
			old := w.library.Photos()
			w.next(wait)
			w.holds("while it changes", old)
			w.immich.month = nil
			w.minute()
			w.same("when it stays")
		})
	}
}

func TestChangesCannotBeRead(t *testing.T) {
	w := start(t, few()...)
	w.run()
	w.immich.changes = func([]photo.Change, error) ([]photo.Change, error) { return nil, errors.New("made up") }
	w.fake.Add(at(5, 2031, 4, 5))
	if d := w.next(time.Minute); d != 5*time.Second {
		t.Errorf("it waits for %v", d)
	}
	w.same("what the counts tell")
	w.fake.Change(id(3), func(p *immichtest.Photo) { p.Favorite = true })
	w.next(24 * time.Hour)
	w.same("after a day")
	w.immich.changes = nil
	w.next(time.Minute)
	if n := w.immich.found; n != 0 {
		t.Errorf("the search goes back to %d changes from before everything was read", n)
	}
}

func TestCountsThatStayDifferent(t *testing.T) {
	stuck := at(5, 2031, 3, 5)
	stuck.Unread = true
	w := start(t, append(few(), stuck)...)
	w.run()
	w.immich.took(string(march))
	reads := []int{}
	for minute := 1; minute <= 260; minute++ {
		w.minute()
		if w.immich.took(string(march)) > 0 {
			reads = append(reads, minute)
		}
	}
	if want := []int{1, 3, 7, 15, 31, 63, 123, 183, 243}; !slices.Equal(reads, want) {
		t.Errorf("read after %v minutes, want %v", reads, want)
	}
	// Another count is something new
	other := at(6, 2031, 3, 6)
	other.Unread = true
	w.fake.Add(other)
	w.minute()
	if w.immich.took(string(march)) != 1 {
		t.Error("the month is not read when its count changes")
	}
	for range 10 {
		w.minute()
	}
	w.immich.took(string(march))
	w.fake.Delete(id(3)) // Only the count tells
	w.minute()
	if w.immich.took(string(march)) != 1 {
		t.Error("the month is not read when its count changes and nothing else does")
	}
	w.minute()
	if w.immich.took(string(march)) != 1 {
		t.Error("after another count, it has to look again soon")
	}
	w.fake.Change(id(5), func(p *immichtest.Photo) { p.Unread = false })
	w.minute()
	w.same("when the photo was read")
	w.immich.took(string(march))
	w.minute()
	if w.immich.took(string(march)) != 1 {
		t.Error("after a change that leaves the counts different, it has to look again soon")
	}
}

// TestAChangeBeforeAFailure is of a month that is read for a change, but not
// in the same look that found it.
func TestAChangeBeforeAFailure(t *testing.T) {
	stuck := at(5, 2031, 3, 5)
	stuck.Unread = true
	w := start(t, append(few(), stuck)...)
	w.run()
	for range 20 {
		w.minute()
	}
	w.fake.Change(id(3), func(p *immichtest.Photo) { p.Favorite = true })
	w.immich.months = func([]photo.MonthCount, error) ([]photo.MonthCount, error) { return nil, errors.New("made up") }
	w.next(time.Minute)
	w.immich.months = nil
	w.next(5 * time.Second)
	w.same("after the failure")
	w.immich.took(string(march))
	w.minute()
	if w.immich.took(string(march)) != 1 {
		t.Error("it does not look again soon")
	}
}

func many(n int) []immichtest.Photo {
	photos := make([]immichtest.Photo, n)
	for i := range photos {
		photos[i] = at(i+1, 2031, time.Month(1+i%12), 1+i%28)
	}
	return photos
}

func TestManyChanges(t *testing.T) {
	w := start(t, many(5100)...)
	w.run()
	w.immich.took("month")
	touch := func() {
		for i := range 5001 {
			w.fake.Change(id(i+1), func(p *immichtest.Photo) { p.Favorite = !p.Favorite })
		}
	}
	touch()
	last := w.library.Photos()
	for range 9 {
		w.minute()
	}
	if n := w.immich.took("month"); n != 0 {
		t.Errorf("%d months were read within ten minutes of the last time", n)
	}
	w.holds("within ten minutes", last)
	w.minute()
	if n := w.immich.took("month"); n != 12 {
		t.Errorf("%d months were read, want 12", n)
	}
	w.same("after ten minutes")

	w.next(10 * time.Minute)
	touch()
	w.minute()
	if n := w.immich.took("month"); n != 12 {
		t.Errorf("%d months were read, want 12", n)
	}
	for range 4 {
		w.minute()
		if w.immich.found != 5001 {
			t.Fatalf("found %d", w.immich.found)
		}
	}
	if n := w.immich.took("month"); n != 0 {
		t.Errorf("%d months were read again for changes it had", n)
	}
	w.minute()
	w.minute()
	w.minute()
	if w.immich.found != 0 {
		t.Errorf("the search still finds %d", w.immich.found)
	}
	w.same("in the end")
}

func TestAChangeWhileAMonthIsRead(t *testing.T) {
	w := start(t, few()...)
	w.run()
	w.minute()
	changed := 0
	// Only as often as it is worth trying again
	for _, times := range []int{1, 10} {
		changed = 0
		w.immich.read = func(m photo.Month, photos []photo.Photo) []photo.Photo {
			if m != march || changed == times {
				return photos
			}
			// Someone loves a photo of this month here and there, after the
			// old content was read
			changed++
			w.fake.Change(id(3), func(p *immichtest.Photo) { p.Favorite = !p.Favorite })
			now, err := w.immich.Client.Month(t.Context(), m)
			if err != nil {
				t.Error(err)
			}
			w.library.Replace([]library.Load{{Month: m, Since: w.library.Mark(m), Photos: now}})
			return photos
		}
		w.fake.Change(id(3), func(p *immichtest.Photo) { p.City = "Quorrin" })
		w.fake.Change(id(4), func(p *immichtest.Photo) { p.City = "Quorrin" })
		w.minute()
		w.same(fmt.Sprintf("after %d changes", changed))
		if times == 10 && changed == times {
			t.Error("it does not give up")
		}
	}
	w.immich.read = nil
	w.minute()
	w.same("in the end")
}

// TestAMonthThatComesBack has a photo added here to a month right after Immich
// said that there is no such month.
func TestAMonthThatComesBack(t *testing.T) {
	w := start(t, few()...)
	w.run()
	w.fake.Delete(id(3))
	w.immich.months = func(counts []photo.MonthCount, err error) ([]photo.MonthCount, error) {
		w.immich.months = nil
		w.fake.Add(at(5, 2031, 3, 5))
		now, merr := w.immich.Client.Month(t.Context(), march)
		if merr != nil {
			t.Error(merr)
		}
		w.library.Replace([]library.Load{{Month: march, Since: w.library.Mark(march), Photos: now}})
		return counts, err
	}
	w.minute()
	w.same("right after")
}

// TestAPhotoLeavesItsMonth has another one take its place, so that the count
// stays, and the search miss that one.
func TestAPhotoLeavesItsMonth(t *testing.T) {
	w := start(t, few()...)
	w.run()
	w.immich.changes = func(changes []photo.Change, err error) ([]photo.Change, error) {
		return slices.DeleteFunc(changes, func(c photo.Change) bool { return string(c.ID) == id(5) }), err
	}
	w.fake.Change(id(3), func(p *immichtest.Photo) { p.Taken = time.Date(2031, 4, 9, 0, 0, 0, 0, time.UTC) })
	w.fake.Add(at(5, 2031, 3, 5))
	w.minute()
	w.same("after it left")
}

func TestOnceADay(t *testing.T) {
	w := start(t, few()...)
	w.run()
	w.immich.changes = func([]photo.Change, error) ([]photo.Change, error) { return []photo.Change{}, nil }
	w.fake.Change(id(3), func(p *immichtest.Photo) { p.Favorite = true })
	old := w.library.Photos()
	w.next(23 * time.Hour)
	w.holds("before the day is over", old)
	w.next(time.Hour)
	w.same("after a day")
	w.immich.took("month")
	w.next(23 * time.Hour)
	if n := w.immich.took("month"); n != 0 {
		t.Errorf("%d months were read again", n)
	}
}

func TestAnotherVersion(t *testing.T) {
	w := start(t, few()...)
	w.run()
	if strings.Contains(w.log.String(), "version") {
		t.Error("a warning about the version it was checked with")
	}
	w.immich.version = "4.1.0"
	w.fake.Add(at(5, 2031, 4, 5))
	w.minute()
	w.minute()
	w.same("with another version")
	if n := strings.Count(w.log.String(), "version=4.1.0"); n != 1 {
		t.Errorf("%d warnings, want 1", n)
	}
}

func TestStopping(t *testing.T) {
	w := start(t, few()...)
	w.run()
	w.build()
	reading := make(chan struct{})
	w.immich.month = func(ctx context.Context, _ photo.Month) error {
		close(reading)
		<-ctx.Done()
		return ctx.Err()
	}
	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan struct{})
	go func() {
		defer close(done)
		w.syncer.Run(ctx)
	}()
	<-reading
	w.log.Reset()
	cancel()
	select {
	case <-done:
	case <-time.After(10 * time.Second):
		t.Fatal("it does not stop")
	}
	if w.log.Len() > 0 {
		t.Errorf("stopping is no failure: %s", w.log)
	}
	w.same("after it was stopped")
}

// TestStoppingWhileAMonthIsReadAgain ends in the moment when a month that
// changed here is asked for a second time.
func TestStoppingWhileAMonthIsReadAgain(t *testing.T) {
	w := start(t, few()...)
	w.run()
	w.build()
	old := w.library.Photos()
	w.fake.Add(at(5, 2031, 4, 5))
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	asked := 0
	w.immich.month = func(ctx context.Context, m photo.Month) error {
		if m == march {
			if asked++; asked == 2 {
				cancel()
				return ctx.Err()
			}
			w.library.Replace([]library.Load{{Month: m, Since: w.library.Mark(m), Photos: old[m]}})
		}
		return nil
	}
	w.syncer.Run(ctx)
	if asked != 2 {
		t.Fatalf("asked %d times", asked)
	}
	w.holds("after it was stopped", old)
}

// slowFile tells when it is written, and waits for the end.
type slowFile struct {
	writing chan struct{}
	saved   []int
	err     error
}

func (f *slowFile) Load() (months, error) { return nil, os.ErrNotExist }

func (f *slowFile) Save(ctx context.Context, m months) error {
	if f.writing != nil {
		close(f.writing)
		<-ctx.Done()
		return ctx.Err()
	}
	n := 0
	for _, photos := range m {
		n += len(photos)
	}
	f.saved = append(f.saved, n)
	return f.err
}

func (w *world) with(f sync.File) {
	w.library = library.New("1")
	w.syncer = sync.New(sync.Options{
		Immich: w.immich, File: f, Library: w.library, Log: slog.New(slog.NewTextHandler(w.log, nil)),
		Now: w.clock.Now, After: w.clock.After, Every: time.Minute, Whole: 24 * time.Hour,
	})
	w.syncer.Restore()
}

func TestStoppingWhileTheFileIsWritten(t *testing.T) {
	w := start(t, few()...)
	f := &slowFile{writing: make(chan struct{})}
	w.with(f)
	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan struct{})
	go func() {
		defer close(done)
		w.syncer.Run(ctx)
	}()
	<-f.writing
	cancel()
	<-done
	if strings.Contains(w.log.String(), "WARN") {
		t.Errorf("stopping is no failure: %s", w.log)
	}
}

func TestWhenTheFileIsWritten(t *testing.T) {
	w := start(t, few()...)
	f := &slowFile{}
	w.with(f)
	w.run()
	for i := range 35 {
		if i < 12 {
			w.fake.Add(at(100+i, 2031, 4, 5))
		}
		w.minute()
	}
	// At once, then after ten minutes, and what came after that. Not when
	// nothing changed
	if want := []int{4, 14, 16}; !slices.Equal(f.saved, want) {
		t.Errorf("written with %v photos, want %v", f.saved, want)
	}
	f.err = errors.New("made up")
	w.fake.Add(at(200, 2031, 4, 5))
	for range 15 {
		w.minute()
	}
	f.err = nil
	w.next(24 * time.Hour)
	if want := []int{4, 14, 16, 17, 17, 17}; !slices.Equal(f.saved, want) {
		t.Errorf("written with %v photos, want %v", f.saved, want)
	}
	w.same("whatever happens to the file")
}

func TestAFileOfNoUse(t *testing.T) {
	w := start(t, few()...)
	w.run()
	path := filepath.Join(w.dir, "library", "photos.jsonl")
	if err := os.WriteFile(path, []byte(`{"format":0}`), 0o600); err != nil {
		t.Fatal(err)
	}
	w.fake.Stop()
	w.build()
	if w.syncer.Ready() || !strings.Contains(w.log.String(), "another format") {
		t.Errorf("the file was taken for the list, or nothing was said: %s", w.log)
	}
	w.fake.Resume()
	w.run()
	w.same("without the file")
	w.fake.Stop()
	w.build()
	if !w.syncer.Ready() {
		t.Error("the file was not made again")
	}
}

// TestTheLogTellsNothing goes through what can go wrong, and looks for all
// that must not be in a log.
func TestTheLogTellsNothing(t *testing.T) {
	w := start(t, immichtest.Photos(immichtest.Ordinary)...)
	w.run()
	w.immich.version = "4.1.0"
	stuck := at(9001, 2031, 4, 1)
	stuck.Unread = true
	w.fake.Add(stuck)
	w.minute()
	w.fake.Trash(id(3))
	w.minute()
	// A date that no month has room for
	w.fake.Add(immichtest.Photo{ID: id(9002), FileName: "made-up.jpg", Taken: time.Date(12031, 1, 1, 0, 0, 0, 0, time.UTC)})
	w.next(time.Minute)
	w.fake.Delete(id(9002))
	w.next(time.Minute)
	w.fake.Stop()
	w.next(time.Minute)
	if err := os.WriteFile(filepath.Join(w.dir, "library", "photos.jsonl"), []byte(`{"format":1}{"month":7}`), 0o600); err != nil {
		t.Fatal(err)
	}
	w.build()
	if err := os.RemoveAll(filepath.Join(w.dir, "library")); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(w.dir, "library"), nil, 0o600); err != nil {
		t.Fatal(err)
	}
	w.fake.Resume()
	w.run()

	log := w.log.String()
	for _, want := range []string{"a date out of range", "broken", "not a directory", "the connection was closed", "took=", "photos="} {
		if !strings.Contains(log, want) {
			t.Errorf("%q is not in the log", want)
		}
	}
	secrets := []string{immichtest.Key, w.fake.URL(), strings.TrimPrefix(w.fake.URL(), "http://"), w.dir, "photos.jsonl", "made-up", "0000-4000"}
	for m, photos := range w.there() {
		secrets = append(secrets, string(m))
		for _, p := range photos {
			if p.City != "" {
				secrets = append(secrets, p.City)
			}
		}
	}
	// The time in front of a line is not from a photo
	for line := range strings.Lines(log) {
		_, rest, _ := strings.Cut(line, " ")
		for _, secret := range secrets {
			if strings.Contains(rest, secret) {
				t.Fatalf("the log tells %q: %s", secret, rest)
			}
		}
	}
}

// BenchmarkLarge takes 200,000 photos from Immich to the file, and from the
// file to the library.
func BenchmarkLarge(b *testing.B) {
	fake := immichtest.Start(immichtest.Options{Photos: immichtest.Photos(immichtest.Large)})
	defer fake.Close()
	client, err := immich.New(fake.URL(), config.NewSecret(immichtest.Key))
	if err != nil {
		b.Fatal(err)
	}
	dir := b.TempDir()
	file, err := store.NewList(dir)
	if err != nil {
		b.Fatal(err)
	}
	waits := make(chan struct{}, 1)
	build := func() *sync.Syncer {
		return sync.New(sync.Options{
			Immich: client, File: file, Library: library.New("1"), Log: slog.New(slog.DiscardHandler), Now: time.Now,
			After: func(time.Duration) <-chan time.Time { waits <- struct{}{}; return nil },
			Every: time.Minute, Whole: 24 * time.Hour,
		})
	}
	b.Run("read and write", func(b *testing.B) {
		for b.Loop() {
			if err := os.RemoveAll(filepath.Join(dir, "library")); err != nil {
				b.Fatal(err)
			}
			ctx, cancel := context.WithCancel(b.Context())
			done := make(chan struct{})
			go func() { defer close(done); build().Run(ctx) }()
			<-waits
			cancel()
			<-done
		}
		st, err := os.Stat(filepath.Join(dir, "library", "photos.jsonl"))
		if err != nil {
			b.Fatal(err)
		}
		b.ReportMetric(float64(st.Size())/1e6, "MB")
	})
	b.Run("restore", func(b *testing.B) {
		for b.Loop() {
			s := build()
			if s.Restore(); !s.Ready() {
				b.Fatal("nothing was restored")
			}
		}
	})
	b.Run("write", func(b *testing.B) {
		months, err := file.Load()
		if err != nil {
			b.Fatal(err)
		}
		for b.Loop() {
			if err := file.Save(b.Context(), months); err != nil {
				b.Fatal(err)
			}
		}
	})
}
