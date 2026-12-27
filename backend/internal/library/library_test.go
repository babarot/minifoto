package library_test

import (
	"fmt"
	"reflect"
	"sync"
	"testing"
	"time"

	"github.com/babarot/minifoto/backend/internal/library"
	"github.com/babarot/minifoto/backend/internal/photo"
)

const april, may, june photo.Month = "2031-04", "2031-05", "2031-06"

// taken is a photo with nothing special about it.
func taken(id string, year int, month time.Month, day int) photo.Photo {
	at := time.Date(year, month, day, 12, 0, 0, 0, time.UTC)
	return photo.Photo{ID: photo.ID(id), Local: at, Added: at, Ratio: 1.5, Thumbhash: "AAAA"}
}

// put replaces months that nobody else changes.
func put(t *testing.T, l *library.Library, months map[photo.Month][]photo.Photo) {
	t.Helper()
	var loads []library.Load
	for m, photos := range months {
		loads = append(loads, library.Load{Month: m, Since: l.Mark(m), Photos: photos})
	}
	if stale := l.Replace(loads); len(stale) > 0 {
		t.Fatalf("Replace refused %v", stale)
	}
}

func holding(t *testing.T, months map[photo.Month][]photo.Photo) *library.Library {
	t.Helper()
	l := library.New("1")
	put(t, l, months)
	return l
}

func view(t *testing.T, key string) library.View {
	t.Helper()
	v, ok := library.ParseView(key)
	if !ok {
		t.Fatalf("ParseView(%q) refused it", key)
	}
	return v
}

func ids(photos []photo.Photo) []string {
	got := []string{}
	for _, p := range photos {
		got = append(got, string(p.ID))
	}
	return got
}

// shown is what a view has, as "month: IDs", read the way the screen does.
func shown(t *testing.T, l *library.Library, v library.View) []string {
	t.Helper()
	got := []string{}
	for _, b := range l.Skeleton(v) {
		photos, ok := l.Month(v, b.Month, b.Version)
		if !ok {
			t.Fatalf("%s is not there in the version of the skeleton", b.Month)
		}
		if len(photos) != len(b.Ratios) {
			t.Errorf("%s has %d photos, and %d in the skeleton", b.Month, len(photos), len(b.Ratios))
		}
		got = append(got, fmt.Sprint(b.Month, ": ", ids(photos)))
	}
	return got
}

func equal[T any](t *testing.T, what string, got, want T) {
	t.Helper()
	if !reflect.DeepEqual(got, want) {
		t.Errorf("%s: got %v, want %v", what, got, want)
	}
}

func TestMonthsAreLatestFirstAndPhotosAsGiven(t *testing.T) {
	l := holding(t, map[photo.Month][]photo.Photo{
		april: {taken("b", 2031, 4, 2), taken("c", 2031, 4, 9), taken("a", 2031, 4, 1)},
		june:  {taken("e", 2031, 6, 1)},
		may:   {taken("d", 2031, 5, 1)},
	})
	equal(t, "library", shown(t, l, view(t, "library")), []string{"2031-06: [e]", "2031-05: [d]", "2031-04: [b c a]"})
}

func TestNothingIsNotNil(t *testing.T) {
	l := library.New("1")
	for _, key := range []string{"library", "recent", "loved"} {
		if got := l.Skeleton(view(t, key)); got == nil || len(got) != 0 {
			t.Errorf("Skeleton of %s is %#v, want an empty slice", key, got)
		}
	}
	if got := l.Differing(nil); got == nil || len(got) != 0 {
		t.Errorf("Differing is %#v, want an empty slice", got)
	}
	if got := l.MonthsWith(nil); got == nil || len(got) != 0 {
		t.Errorf("MonthsWith is %#v, want an empty slice", got)
	}
	if got := l.Photos(); got == nil || len(got) != 0 {
		t.Errorf("Photos is %#v, want an empty map", got)
	}
}

// TestNothingIsShared changes what was given and what was returned.
func TestNothingIsShared(t *testing.T) {
	given := []photo.Photo{taken("a", 2031, 4, 1)}
	l := holding(t, map[photo.Month][]photo.Photo{april: given})
	all := view(t, "library")
	before := l.Skeleton(all)[0]

	given[0].ID = "x"
	got := l.Skeleton(all)[0]
	got.Days[0].Count, got.Ratios[0] = 99, 99
	photos, _ := l.Month(all, april, before.Version)
	photos[0].ID = "x"
	l.Photos()[april][0].ID = "x"

	now := l.Skeleton(all)[0]
	equal(t, "days", now.Days, []library.Day{{Day: 1, Count: 1}})
	equal(t, "ratios", now.Ratios, []byte{165})
	equal(t, "photos", shown(t, l, all), []string{"2031-04: [a]"})
	equal(t, "everything", ids(l.Photos()[april]), []string{"a"})
}

// TestAMoveIsNeverSeenHalfDone moves a photo to and fro between two months
// while others read.
func TestAMoveIsNeverSeenHalfDone(t *testing.T) {
	p := taken("a", 2031, 4, 30)
	p.Loved = true
	l := holding(t, map[photo.Month][]photo.Photo{april: {p}})
	done := make(chan struct{})
	var wg sync.WaitGroup
	for _, key := range []string{"library", "loved", "recent"} {
		v := view(t, key)
		wg.Go(func() {
			for {
				select {
				case <-done:
					return
				default:
				}
				n := 0
				for _, b := range l.Skeleton(v) {
					n += len(b.Ratios)
				}
				if n != 1 {
					t.Errorf("%s has %d photos, want 1", key, n)
					return
				}
				if all := l.Photos(); len(all) != 1 {
					t.Errorf("there are %d months, want 1", len(all))
					return
				}
			}
		})
	}
	from, to := april, may
	for range 2000 {
		stale := l.Replace([]library.Load{
			{Month: from, Since: l.Mark(from)},
			{Month: to, Since: l.Mark(to), Photos: []photo.Photo{p}},
		})
		if len(stale) > 0 {
			t.Errorf("Replace refused %v", stale)
		}
		from, to = to, from
	}
	close(done)
	wg.Wait()
}

// TestNoChangeIsLost has many add photos to the same month at once. Each
// puts in what it read and one more, so one that is let in though the month
// changed takes away what another added.
func TestNoChangeIsLost(t *testing.T) {
	l := library.New("1")
	const writers, each = 8, 25
	var wg sync.WaitGroup
	for w := range writers {
		wg.Go(func() {
			for i := range each {
				p := taken(fmt.Sprint(w, "-", i), 2031, 4, 1)
				for {
					since := l.Mark(april)
					photos := append(l.Photos()[april], p)
					if len(l.Replace([]library.Load{{Month: april, Since: since, Photos: photos}})) == 0 {
						break
					}
				}
			}
		})
	}
	wg.Wait()
	equal(t, "photos", len(l.Photos()[april]), writers*each)
}

func TestAnOldLoadIsRefused(t *testing.T) {
	a, b, c := taken("a", 2031, 4, 1), taken("b", 2031, 4, 1), taken("c", 2031, 4, 1)
	for _, tt := range []struct {
		name      string
		before    []photo.Photo
		meanwhile [][]photo.Photo
	}{
		{"it changed", []photo.Photo{a}, [][]photo.Photo{{b}}},
		{"the same was put in again", []photo.Photo{a}, [][]photo.Photo{{a}}},
		{"it changed and changed back", []photo.Photo{a}, [][]photo.Photo{{b}, {a}}},
		{"it came", nil, [][]photo.Photo{{a}}},
		{"it came and went", nil, [][]photo.Photo{{a}, nil}},
		{"it went", []photo.Photo{a}, [][]photo.Photo{nil}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			l := library.New("1")
			if tt.before != nil {
				put(t, l, map[photo.Month][]photo.Photo{april: tt.before})
			}
			since := l.Mark(april)
			for _, photos := range tt.meanwhile {
				put(t, l, map[photo.Month][]photo.Photo{april: photos})
			}
			want := l.Photos()

			stale := l.Replace([]library.Load{{Month: april, Since: since, Photos: []photo.Photo{c}}})
			equal(t, "stale", stale, []photo.Month{april})
			equal(t, "photos", l.Photos(), want)

			put(t, l, map[photo.Month][]photo.Photo{april: {c}})
			equal(t, "photos after it was read again", ids(l.Photos()[april]), []string{"c"})
		})
	}
}

func TestOneOldMonthHoldsBackTheOthers(t *testing.T) {
	l := holding(t, map[photo.Month][]photo.Photo{april: {taken("a", 2031, 4, 1)}, may: {taken("b", 2031, 5, 1)}})
	loads := []library.Load{
		{Month: april, Since: l.Mark(april)},
		{Month: may, Since: l.Mark(may), Photos: []photo.Photo{taken("a", 2031, 5, 1)}},
	}
	put(t, l, map[photo.Month][]photo.Photo{may: {taken("c", 2031, 5, 1)}})
	want := l.Photos()
	equal(t, "stale", l.Replace(loads), []photo.Month{may})
	equal(t, "photos", l.Photos(), want)

	// The other month was not touched, so its load is still good
	loads[1].Since = l.Mark(may)
	equal(t, "stale the second time", len(l.Replace(loads)), 0)
	equal(t, "photos", shown(t, l, view(t, "library")), []string{"2031-05: [a]"})
}

func TestTheSameMonthTwiceIsRefused(t *testing.T) {
	l := library.New("1")
	stale := l.Replace([]library.Load{
		{Month: april, Photos: []photo.Photo{taken("a", 2031, 4, 1)}},
		{Month: april, Photos: []photo.Photo{taken("b", 2031, 4, 1)}},
	})
	equal(t, "stale", stale, []photo.Month{april})
	equal(t, "months", len(l.Photos()), 0)
}

func TestDiffering(t *testing.T) {
	l := holding(t, map[photo.Month][]photo.Photo{
		april: {taken("a", 2031, 4, 1)},
		may:   {taken("b", 2031, 5, 1), taken("c", 2031, 5, 1)},
		june:  {taken("d", 2031, 6, 1)},
	})
	got := l.Differing([]photo.MonthCount{{Month: "2031-07", Count: 3}, {Month: "2031-08", Count: 0}, {Month: may, Count: 1}, {Month: april, Count: 1}})
	equal(t, "differing", got, []photo.Month{"2031-07", june, may})
	equal(t, "against nothing", l.Differing(nil), []photo.Month{june, may, april})
}

// TestMonthsWith has a photo in two months, as when one moves while they are
// read one after the other.
func TestMonthsWith(t *testing.T) {
	l := holding(t, map[photo.Month][]photo.Photo{
		april: {taken("a", 2031, 4, 1), taken("b", 2031, 4, 1)},
		may:   {taken("a", 2031, 5, 1)},
		june:  {taken("c", 2031, 6, 1)},
	})
	equal(t, "a", l.MonthsWith([]photo.ID{"a", "nobody"}), []photo.Month{may, april})
	equal(t, "b and c", l.MonthsWith([]photo.ID{"b", "c"}), []photo.Month{june, april})
}
