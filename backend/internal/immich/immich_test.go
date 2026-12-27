package immich_test

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"image/jpeg"
	"io"
	"io/fs"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/babarot/minifoto/backend/internal/config"
	"github.com/babarot/minifoto/backend/internal/immich"
	"github.com/babarot/minifoto/backend/internal/immichtest"
	"github.com/babarot/minifoto/backend/internal/photo"
)

const (
	first  = "00000001-0000-4000-8000-000000000001"
	second = "00000002-0000-4000-8000-000000000002"
	third  = "00000003-0000-4000-8000-000000000003"
	fourth = "00000004-0000-4000-8000-000000000004"
)

func client(t *testing.T, url, key string) *immich.Client {
	t.Helper()
	c, err := immich.New(url, config.NewSecret(key))
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func start(t *testing.T, o immichtest.Options) (*immichtest.Immich, *immich.Client) {
	t.Helper()
	f := immichtest.Start(o)
	t.Cleanup(f.Close)
	return f, client(t, f.URL(), immichtest.Key)
}

func months(t *testing.T, c *immich.Client, want ...photo.MonthCount) {
	t.Helper()
	got, err := c.Months(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(got, want) {
		t.Errorf("months: got %v, want %v", got, want)
	}
}

func month(t *testing.T, c *immich.Client, m photo.Month, want ...photo.Photo) {
	t.Helper()
	got, err := c.Month(t.Context(), m)
	if err != nil {
		t.Fatal(err)
	}
	// The tiny pictures are checked apart
	for i := range got {
		got[i].Thumbhash = ""
	}
	if !slices.Equal(got, want) {
		t.Errorf("%s:\n got %+v\nwant %+v", m, got, want)
	}
}

func TestMonth(t *testing.T) {
	added := time.Date(2031, 6, 1, 2, 3, 4, 567891e3, time.UTC)
	_, c := start(t, immichtest.Options{Photos: []immichtest.Photo{
		{
			// Half past midnight on the first of April in a place 9 hours
			// ahead, where UTC is still in March
			ID: first, Taken: time.Date(2031, 3, 31, 15, 30, 0, 120e6, time.UTC), Offset: 9 * time.Hour,
			Added: added, Width: 4000, Height: 3000, City: "Ostmere", Located: true, Lat: -48.5, Lon: -123.25,
		},
		{
			// The other way: the evening of the 30th, where UTC is in May
			ID: second, Taken: time.Date(2031, 5, 1, 9, 15, 0, 0, time.UTC), Offset: -9*time.Hour - 45*time.Minute,
			Added: added, Width: 1080, Height: 1920, Video: true, Length: 1500 * time.Millisecond, Favorite: true,
		},
		{
			// A picture that moves has a length as well, and is no video.
			// Zero is a place
			ID: third, Taken: time.Date(2031, 4, 10, 18, 30, 0, 0, time.UTC), Offset: 5*time.Hour + 30*time.Minute,
			Added: added, Width: 1, Height: 3000, Length: time.Second, Located: true,
		},
		{ID: fourth, Taken: time.Date(2031, 2, 3, 4, 5, 6, 0, time.UTC), Added: added},
	}})
	months(t, c, photo.MonthCount{Month: "2031-04", Count: 3}, photo.MonthCount{Month: "2031-02", Count: 1})
	addedMs := time.Date(2031, 6, 1, 2, 3, 4, 567e6, time.UTC)
	month(t, c, "2031-04",
		photo.Photo{
			ID: second, Local: time.Date(2031, 4, 30, 23, 30, 0, 0, time.UTC), Added: addedMs, Ratio: 0.563,
			Loved: true, Video: true, Length: 1500 * time.Millisecond,
		},
		photo.Photo{
			ID: third, Local: time.Date(2031, 4, 11, 0, 0, 0, 0, time.UTC), Added: addedMs, Ratio: 0.001, Located: true,
		},
		photo.Photo{
			ID: first, Local: time.Date(2031, 4, 1, 0, 30, 0, 120e6, time.UTC), Added: addedMs, Ratio: 1.333,
			City: "Ostmere", Located: true, Lat: -48.5, Lon: -123.25,
		},
	)
	month(t, c, "2031-02", photo.Photo{ID: fourth, Local: time.Date(2031, 2, 3, 4, 5, 6, 0, time.UTC), Added: addedMs, Ratio: 1})
	month(t, c, "2031-01")
}

// TestEverySet reads all there is of each set, a few months at a time and
// the changes meanwhile, as the server does.
func TestEverySet(t *testing.T) {
	for _, set := range []immichtest.Set{immichtest.Empty, immichtest.Ordinary, immichtest.Plain, immichtest.Large} {
		t.Run(string(set), func(t *testing.T) {
			t.Parallel()
			photos := immichtest.Photos(set)
			known := make(map[photo.ID]immichtest.Photo, len(photos))
			for _, p := range photos {
				known[photo.ID(p.ID)] = p
			}
			_, c := start(t, immichtest.Options{Photos: photos})
			t.Run("months", func(t *testing.T) {
				t.Parallel()
				everyMonth(t, c, known)
			})
			t.Run("changes", func(t *testing.T) {
				t.Parallel()
				changes, err := c.Changes(t.Context(), time.Date(2001, 1, 1, 0, 0, 0, 0, time.UTC))
				if err != nil {
					t.Fatal(err)
				}
				seen := map[photo.ID]bool{}
				for _, ch := range changes {
					seen[ch.ID] = true
					k := known[ch.ID]
					if !ch.Updated.Equal(k.Updated) || string(ch.Month) != k.Taken.Add(k.Offset).Format("2006-01") {
						t.Fatalf("got %+v from %+v", ch, k)
					}
				}
				if len(changes) != len(known) || len(seen) != len(known) {
					t.Errorf("%d changes of %d photos, want %d", len(changes), len(seen), len(known))
				}
			})
		})
	}
}

func everyMonth(t *testing.T, c *immich.Client, known map[photo.ID]immichtest.Photo) {
	counts, err := c.Months(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	var mu sync.Mutex
	seen := map[photo.ID]bool{}
	var wg sync.WaitGroup
	todo := make(chan photo.MonthCount)
	for range 6 {
		wg.Go(func() {
			for m := range todo {
				photos, err := c.Month(t.Context(), m.Month)
				if err != nil || len(photos) != m.Count {
					t.Errorf("%s has %d photos, and says %d: %v", m.Month, len(photos), m.Count, err)
				}
				mu.Lock()
				for _, p := range photos {
					seen[p.ID] = true
				}
				mu.Unlock()
				checkMonth(t, m.Month, photos, known)
			}
		})
	}
	for i, m := range counts {
		if i > 0 && counts[i-1].Month <= m.Month {
			t.Errorf("%s comes after %s", m.Month, counts[i-1].Month)
		}
		todo <- m
	}
	close(todo)
	wg.Wait()
	if len(seen) != len(known) {
		t.Errorf("read %d of %d photos", len(seen), len(known))
	}
}

func checkMonth(t *testing.T, m photo.Month, photos []photo.Photo, known map[photo.ID]immichtest.Photo) {
	for i, p := range photos {
		k := known[p.ID]
		if !p.Local.Equal(k.Taken.Add(k.Offset)) || p.Local.Format("2006-01") != string(m) {
			t.Errorf("%s: taken at %s, and in %s", p.ID, p.Local, m)
			return
		}
		if i > 0 && photos[i-1].Local.Format(time.DateOnly) < p.Local.Format(time.DateOnly) {
			t.Errorf("%s: the days are out of order", m)
			return
		}
		if p.City != k.City || p.Located != k.Located || p.Lat != k.Lat || p.Lon != k.Lon || p.Video != k.Video || p.Loved != k.Favorite {
			t.Errorf("got %+v from %+v", p, k)
			return
		}
		if b, err := base64.StdEncoding.DecodeString(p.Thumbhash); err != nil || len(b) < 6 {
			t.Errorf("%s: thumbhash %q", p.ID, p.Thumbhash)
			return
		}
	}
}

func TestChanges(t *testing.T) {
	now := time.Date(2031, 6, 1, 0, 0, 0, 0, time.UTC)
	tick := func() time.Time { now = now.Add(time.Second); return now }
	old := time.Date(2031, 5, 1, 0, 0, 0, 0, time.UTC)
	at := func(day int) time.Time { return time.Date(2031, 3, day, 0, 0, 0, 0, time.UTC) }
	// The clock of the fake moves with each request too, so the changes are
	// made at moments that are read from what they were
	f, c := start(t, immichtest.Options{Now: tick, Photos: []immichtest.Photo{
		{ID: first, Taken: at(1), Updated: old},
		{ID: second, Taken: at(2), Updated: old},
		{ID: third, Taken: at(3), Updated: old},
	}})
	ids := func(since time.Time) (got []photo.ID) {
		t.Helper()
		changes, err := c.Changes(t.Context(), since)
		if err != nil {
			t.Fatal(err)
		}
		for _, ch := range changes {
			got = append(got, ch.ID)
		}
		slices.Sort(got)
		return got
	}
	since := old.Add(time.Millisecond)
	if got := ids(since); len(got) != 0 {
		t.Errorf("before any change: %v", got)
	}
	f.Trash(first)
	f.Change(second, func(p *immichtest.Photo) { p.Archived = true })
	f.Add(immichtest.Photo{ID: fourth, Taken: at(4)})
	if got, want := ids(since), []photo.ID{first, second, fourth}; !slices.Equal(got, want) {
		t.Errorf("got %v, want %v", got, want)
	}
	months(t, c, photo.MonthCount{Month: "2031-03", Count: 2})

	// From the moment of the last change on, that one is still there. A
	// time in another zone, and finer than Immich tells, is no later
	changes, err := c.Changes(t.Context(), since)
	if err != nil {
		t.Fatal(err)
	}
	last := slices.MaxFunc(changes, func(a, b photo.Change) int { return a.Updated.Compare(b.Updated) })
	if last.ID != fourth || last.Month != "2031-03" || last.Updated.Location() != time.UTC {
		t.Errorf("the last change is %+v", last)
	}
	zone := time.FixedZone("", 9*3600)
	if got, want := ids(last.Updated.In(zone).Add(900*time.Microsecond)), []photo.ID{fourth}; !slices.Equal(got, want) {
		t.Errorf("from the last change on: got %v, want %v", got, want)
	}
}

// TestImport follows a file that Immich takes in: first there is a row with
// the date of the file, and later what the file says.
func TestImport(t *testing.T) {
	f, c := start(t, immichtest.Options{})
	f.Add(immichtest.Photo{ID: first, Taken: time.Date(2031, 4, 9, 0, 0, 0, 0, time.UTC), Unread: true, NoThumbnail: true})
	months(t, c, photo.MonthCount{Month: "2031-04", Count: 1})
	month(t, c, "2031-04")
	if _, err := c.Thumbnail(t.Context(), first); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("a picture that is not made: %v", err)
	}
	f.Change(first, func(p *immichtest.Photo) {
		p.Unread, p.Taken, p.Width, p.Height = false, time.Date(2031, 3, 9, 0, 0, 0, 0, time.UTC), 2, 1
	})
	months(t, c, photo.MonthCount{Month: "2031-03", Count: 1})
	photos, err := c.Month(t.Context(), "2031-03")
	if err != nil || len(photos) != 1 || photos[0].Thumbhash != "" || photos[0].Ratio != 2 {
		t.Fatalf("got %+v, %v", photos, err)
	}
	changes, err := c.Changes(t.Context(), time.Date(2001, 1, 1, 0, 0, 0, 0, time.UTC))
	if err != nil || len(changes) != 1 || changes[0].Month != "2031-03" {
		t.Errorf("got %+v, %v", changes, err)
	}
	f.Change(first, func(p *immichtest.Photo) { p.NoThumbnail = false })
	img, err := c.Thumbnail(t.Context(), first)
	if err != nil {
		t.Fatal(err)
	}
	_ = img.Body.Close()
}

func TestPictures(t *testing.T) {
	_, c := start(t, immichtest.Options{Photos: []immichtest.Photo{
		{ID: first, Width: 3000, Height: 2000},
		{ID: second, Width: 3000, Height: 2000, Edited: true},
	}})
	for _, tt := range []struct {
		name          string
		get           func(context.Context, photo.ID) (photo.Image, error)
		id            photo.ID
		width, height int
	}{
		{"small", c.Thumbnail, first, 375, 250},
		{"large", c.Preview, first, 1440, 960},
		{"small, edited", c.Thumbnail, second, 375, 250},
		{"large, edited", c.Preview, second, 1440, 960},
	} {
		img, err := tt.get(t.Context(), tt.id)
		if err != nil {
			t.Fatal(err)
		}
		b, err := io.ReadAll(img.Body)
		_ = img.Body.Close()
		if err != nil || img.Type != "image/jpeg" || img.Size != int64(len(b)) {
			t.Errorf("%s: %d bytes of %s, said to be %d, %v", tt.name, len(b), img.Type, img.Size, err)
		}
		if d, err := jpeg.DecodeConfig(bytes.NewReader(b)); err != nil || d.Width != tt.width || d.Height != tt.height {
			t.Errorf("%s: %dx%d, %v", tt.name, d.Width, d.Height, err)
		}
	}
	for _, id := range []photo.ID{third, "", "x", "../albums", first + "/original"} {
		if _, err := c.Preview(t.Context(), id); !errors.Is(err, fs.ErrNotExist) {
			t.Errorf("%q: %v", id, err)
		}
	}
}

func TestStopAndResume(t *testing.T) {
	f, c := start(t, immichtest.Options{Photos: []immichtest.Photo{{ID: first, Taken: time.Date(2031, 4, 9, 0, 0, 0, 0, time.UTC)}}})
	count := photo.MonthCount{Month: "2031-04", Count: 1}
	months(t, c, count)
	f.Stop()
	if _, err := c.Months(t.Context()); err == nil {
		t.Error("months from an Immich that stopped")
	}
	if _, err := c.Thumbnail(t.Context(), first); err == nil || errors.Is(err, fs.ErrNotExist) {
		t.Errorf("a picture from an Immich that stopped: %v", err)
	}
	f.Resume()
	months(t, c, count)
}

func TestVersionAndClock(t *testing.T) {
	// Far from the clock of this machine
	now := time.Date(2031, 6, 1, 12, 0, 0, 0, time.UTC)
	_, c := start(t, immichtest.Options{Now: func() time.Time { return now }})
	if got, err := c.Now(t.Context()); err != nil || !got.Equal(now) || got.Location() != time.UTC {
		t.Errorf("now: %v, %v", got, err)
	}
	if got, err := c.Version(t.Context()); err != nil || got != "4.0.1" {
		t.Errorf("version: %q, %v", got, err)
	}
}
