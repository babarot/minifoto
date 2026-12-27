package library_test

import (
	"fmt"
	"testing"
	"time"

	"github.com/babarot/minifoto/backend/internal/library"
	"github.com/babarot/minifoto/backend/internal/photo"
)

func TestViews(t *testing.T) {
	loved, video, there, zero := taken("loved", 2031, 4, 3), taken("video", 2031, 4, 2), taken("there", 2031, 5, 1), taken("zero", 2031, 4, 1)
	loved.Loved = true
	video.Video, video.Loved = true, true
	there.City, there.Located, there.Lat, there.Lon = "Quillmere, East: 1", true, -41, -120
	zero.City, zero.Located = "Quillmere", true
	l := holding(t, map[photo.Month][]photo.Photo{april: {loved, video, zero}, may: {there}})

	for _, tt := range []struct {
		key  string
		want []string
	}{
		{"library", []string{"2031-05: [there]", "2031-04: [loved video zero]"}},
		{"loved", []string{"2031-04: [loved video]"}},
		{"video", []string{"2031-04: [video]"}},
		{"recent", []string{"2031-05: [there]", "2031-04: [loved video zero]"}},
		{"place:Quillmere", []string{"2031-04: [zero]"}},
		{"place:Quillmere, East: 1", []string{"2031-05: [there]"}},
		{"place:quillmere", []string{}},
		{"area:-121,-42,-119,-40", []string{"2031-05: [there]"}},
		// The two that are nowhere are not at 0, 0
		{"area:-1,-1,1,1", []string{"2031-04: [zero]"}},
		{"area:-180,-90,180,90", []string{"2031-05: [there]", "2031-04: [zero]"}},
	} {
		equal(t, tt.key, shown(t, l, view(t, tt.key)), tt.want)
	}
	equal(t, "only", shown(t, l, library.Only([]photo.ID{"zero", "nobody", "there", "loved"})), []string{"2031-05: [there]", "2031-04: [loved zero]"})
	equal(t, "only none", shown(t, l, library.Only(nil)), []string{})
	equal(t, "the zero view", shown(t, l, library.View{}), []string{})
}

func TestParseViewRefuses(t *testing.T) {
	for _, key := range []string{
		"", "Library", "library:", "loved:x", "place", "place:", "person:1", "album:1", "area", "area:",
		"area:1,2,3", "area:1,2,3,4,5", "area:a,2,3,4", "area:1,2,3,", "area: 1,2,3,4",
		"area:3,2,1,4", "area:1,4,3,2", "area:1,2,1,4", "area:1,2,3,2",
		"area:-181,0,1,1", "area:0,-91,1,1", "area:0,0,181,1", "area:0,0,1,91",
		"area:NaN,0,1,1", "area:0,NaN,1,1", "area:0,0,NaN,1", "area:0,0,1,NaN", "area:-Inf,0,1,1", "area:0,0,1,Inf",
	} {
		v, ok := library.ParseView(key)
		if ok {
			t.Errorf("ParseView(%q) took it", key)
		}
		l := holding(t, map[photo.Month][]photo.Photo{april: {taken("a", 2031, 4, 1)}})
		if got := l.Skeleton(v); len(got) > 0 {
			t.Errorf("the view of %q shows something", key)
		}
	}
}

// TestAreasSideBySide: a photo on the line between two areas is in one of
// them, and the edge of the world is in the last.
func TestAreasSideBySide(t *testing.T) {
	spot := func(id string, lon, lat float64) photo.Photo {
		p := taken(id, 2031, 4, 1)
		p.Located, p.Lon, p.Lat = true, lon, lat
		return p
	}
	l := holding(t, map[photo.Month][]photo.Photo{april: {
		spot("middle", 0, 0), spot("corner", 180, 90), spot("other", -180, -90), spot("east", 180, 0), spot("north", 0, 90),
	}})
	for key, want := range map[string][]string{
		"area:-180,-90,0,0": {"2031-04: [other]"},
		"area:0,-90,180,0":  {},
		"area:-180,0,0,90":  {},
		"area:0,0,180,90":   {"2031-04: [middle corner east north]"},
	} {
		equal(t, key, shown(t, l, view(t, key)), want)
	}
}

func TestRecent(t *testing.T) {
	start := time.Date(2031, 6, 1, 0, 0, 0, 0, time.UTC)
	// Three that were added after the rest, wherever they are in the library,
	// and one from before it
	newest, between := taken("newest", 2031, 6, 30), taken("between", 2031, 4, 1)
	newest.Added, between.Added = start.Add(2*time.Hour), start.Add(time.Minute)
	last := taken("last", 2024, 1, 1)
	last.Added = start.Add(time.Hour)
	first := taken("first", 2031, 6, 30)
	first.Added = start.Add(-time.Hour)
	// More than fit, half of them at the same moment
	var many []photo.Photo
	for i := range 9000 {
		p := taken(fmt.Sprint("p", i), 2031, 5, 1)
		p.Added = start
		if i%2 == 1 {
			p.Added = start.Add(-time.Minute)
		}
		many = append(many, p)
	}
	l := holding(t, map[photo.Month][]photo.Photo{june: {newest, first}, may: many, april: {between}, "2024-01": {last}})
	recent := view(t, "recent")

	bones := l.Skeleton(recent)
	if len(bones) != 1 || bones[0].Month != june || len(bones[0].Ratios) != 1000 {
		t.Fatalf("got %d months, want the 1000 that were added in June", len(bones))
	}
	if bones[0].Days == nil || len(bones[0].Days) != 0 {
		t.Errorf("Days is %#v, want an empty slice", bones[0].Days)
	}
	photos, ok := l.Month(recent, june, bones[0].Version)
	if !ok {
		t.Fatal("the version of the skeleton is refused")
	}
	want := []string{"newest", "last", "between"}
	for i := range 997 {
		want = append(want, fmt.Sprint("p", 2*i))
	}
	equal(t, "recent", ids(photos), want)
}

func TestRecentIsSplitByTheMonthItWasAdded(t *testing.T) {
	a, b, c := taken("a", 2020, 1, 1), taken("b", 2031, 5, 1), taken("c", 2019, 1, 1)
	a.Added = time.Date(2031, 6, 1, 0, 0, 0, 0, time.UTC)
	b.Added = a.Added.Add(-time.Millisecond)
	c.Added = b.Added.Add(-time.Hour)
	l := holding(t, map[photo.Month][]photo.Photo{may: {b}, "2020-01": {a}, "2019-01": {c}})
	equal(t, "recent", shown(t, l, view(t, "recent")), []string{"2031-06: [a]", "2031-05: [b c]"})
}
