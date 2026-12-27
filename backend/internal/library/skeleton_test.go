package library_test

import (
	"math"
	"reflect"
	"testing"
	"time"

	"github.com/babarot/minifoto/backend/internal/library"
	"github.com/babarot/minifoto/backend/internal/photo"
)

func versionOf(t *testing.T, shape string, photos ...photo.Photo) string {
	t.Helper()
	l := library.New(shape)
	put(t, l, map[photo.Month][]photo.Photo{april: photos})
	return l.Skeleton(view(t, "library"))[0].Version
}

func full() photo.Photo {
	return photo.Photo{
		ID:        "00000001-0000-4000-8000-000000000001",
		Local:     time.Date(2031, 4, 1, 0, 30, 0, 0, time.UTC),
		Added:     time.Date(2031, 4, 2, 0, 0, 0, 0, time.UTC),
		Ratio:     1.333,
		Thumbhash: "AAAA",
		Length:    1500 * time.Millisecond,
		City:      "Quillmere",
		Lat:       -41.25,
		Lon:       -120.5,
	}
}

// TestEveryFieldIsInTheVersion changes one field after the other, also those
// that Photo gets later.
func TestEveryFieldIsInTheVersion(t *testing.T) {
	seen := map[string]string{versionOf(t, "1", full()): "nothing"}
	for i := range reflect.TypeFor[photo.Photo]().NumField() {
		p := full()
		name, f := reflect.TypeFor[photo.Photo]().Field(i).Name, reflect.ValueOf(&p).Elem().Field(i)
		switch v := f.Interface().(type) {
		case time.Time:
			f.Set(reflect.ValueOf(v.Add(time.Millisecond)))
		default:
			switch f.Kind() {
			case reflect.String:
				f.SetString(f.String() + "x")
			case reflect.Bool:
				f.SetBool(!f.Bool())
			case reflect.Float64:
				f.SetFloat(math.Nextafter(f.Float(), 1000))
			case reflect.Int64:
				f.SetInt(f.Int() + int64(time.Millisecond))
			default:
				t.Fatalf("the test does not know how to change %s", name)
			}
		}
		got := versionOf(t, "1", p)
		if other, ok := seen[got]; ok {
			t.Errorf("the version is the same after changing %s as after changing %s", name, other)
		}
		seen[got] = name
	}
}

func TestVersionTellsApart(t *testing.T) {
	a, b := taken("a", 2031, 4, 1), taken("b", 2031, 4, 1)
	// The ID follows the shape
	longer := a
	longer.ID = "2a"
	for _, tt := range []struct {
		name     string
		one, two string
	}{
		{"the order", versionOf(t, "1", a, b), versionOf(t, "1", b, a)},
		{"the number of photos", versionOf(t, "1", a), versionOf(t, "1", a, a)},
		{"the shape", versionOf(t, "1", a), versionOf(t, "2", a)},
		{"where a text ends", versionOf(t, "12", a), versionOf(t, "1", longer)},
	} {
		if tt.one == tt.two {
			t.Errorf("%s does not change the version", tt.name)
		}
	}
}

// TestVersionStays holds the version as it is written in the caches of
// browsers. Another value here makes every one of them read everything again.
func TestVersionStays(t *testing.T) {
	equal(t, "version", versionOf(t, "1", full()), "588f3656792ee67cd4c9cbb0500c1b60")
}

func TestVersionComesBackWithTheContent(t *testing.T) {
	plain := taken("a", 2031, 4, 1)
	loved := plain
	loved.Loved = true
	l := holding(t, map[photo.Month][]photo.Photo{april: {plain}})
	all := view(t, "library")
	first := l.Skeleton(all)[0].Version

	put(t, l, map[photo.Month][]photo.Photo{april: {loved}})
	second := l.Skeleton(all)[0].Version
	if got, ok := l.Month(all, april, first); ok {
		t.Errorf("the old version is answered with %v", ids(got))
	}
	if got, ok := l.Month(all, april, second); !ok || !got[0].Loved {
		t.Errorf("the new version is answered with %v, %v", got, ok)
	}

	put(t, l, map[photo.Month][]photo.Photo{april: {plain}})
	equal(t, "version", l.Skeleton(all)[0].Version, first)
	if got, ok := l.Month(all, april, first); !ok || got[0].Loved {
		t.Errorf("the first version is answered with %v, %v", got, ok)
	}
}

func TestMonthRefuses(t *testing.T) {
	l := holding(t, map[photo.Month][]photo.Photo{april: {taken("a", 2031, 4, 1)}})
	version := l.Skeleton(view(t, "library"))[0].Version
	for _, tt := range []struct {
		key     string
		month   photo.Month
		version string
	}{
		{"library", april, ""},
		{"library", april, "x"},
		{"library", may, version},
		{"library", may, ""},
		{"loved", april, version},
		{"loved", april, ""},
		{"recent", may, version},
	} {
		if _, ok := l.Month(view(t, tt.key), tt.month, tt.version); ok {
			t.Errorf("%s %s in version %q is answered", tt.key, tt.month, tt.version)
		}
	}
}

// TestViewHasAVersionOfItsOwn: what a view does not show does not make the
// browser read it again.
func TestViewHasAVersionOfItsOwn(t *testing.T) {
	loved, other := taken("a", 2031, 4, 2), taken("b", 2031, 4, 1)
	loved.Loved = true
	l := holding(t, map[photo.Month][]photo.Photo{april: {loved, other}})
	all, hearts := view(t, "library"), view(t, "loved")
	was, wasLoved := l.Skeleton(all)[0].Version, l.Skeleton(hearts)[0].Version
	other.City = "Quillmere"
	put(t, l, map[photo.Month][]photo.Photo{april: {loved, other}})
	if l.Skeleton(all)[0].Version == was {
		t.Error("the version of the library stayed")
	}
	equal(t, "version of the loved", l.Skeleton(hearts)[0].Version, wasLoved)
}

func TestDays(t *testing.T) {
	at := func(id string, day, hour, minute int) photo.Photo {
		p := taken(id, 2031, 4, day)
		p.Local = time.Date(2031, 4, day, hour, minute, 59, 999e6, time.UTC)
		return p
	}
	l := holding(t, map[photo.Month][]photo.Photo{april: {
		at("a", 30, 23, 59), at("b", 30, 0, 0), at("c", 2, 0, 0), at("d", 1, 23, 59), at("e", 1, 0, 0),
		// A day that comes again stays apart, so that the counts add up to
		// the place of each photo
		at("f", 2, 12, 0),
	}})
	equal(t, "days", l.Skeleton(view(t, "library"))[0].Days, []library.Day{{Day: 30, Count: 2}, {Day: 2, Count: 1}, {Day: 1, Count: 2}, {Day: 2, Count: 1}})
}

// TestTimesInAnotherZone has the same moments, given with the offset of the
// machine: nothing may depend on it.
func TestTimesInAnotherZone(t *testing.T) {
	p := taken("a", 2031, 4, 30)
	p.Local = time.Date(2031, 4, 30, 20, 0, 0, 0, time.UTC)
	p.Added = time.Date(2031, 4, 30, 20, 0, 0, 0, time.UTC)
	want := holding(t, map[photo.Month][]photo.Photo{april: {p}})
	for _, hours := range []int{9, -21} {
		q, zone := p, time.FixedZone("", hours*3600)
		q.Local, q.Added = p.Local.In(zone), p.Added.In(zone)
		got := holding(t, map[photo.Month][]photo.Photo{april: {q}})
		for _, key := range []string{"library", "recent"} {
			equal(t, key, got.Skeleton(view(t, key)), want.Skeleton(view(t, key)))
		}
	}
	equal(t, "month it was added", want.Skeleton(view(t, "recent"))[0].Month, april)
	equal(t, "day", want.Skeleton(view(t, "library"))[0].Days[0].Day, 30)
}

func TestRatios(t *testing.T) {
	for _, tt := range []struct {
		ratio float64
		want  byte
	}{
		{1, 128}, {1.5, 165}, {0.667, 91}, {1.333, 155}, {0.75, 101}, {2, 192}, {0.5, 64},
		{0.25, 0}, {0.1, 0}, {0.001, 0}, {3.95, 255}, {4, 255}, {50, 255},
	} {
		p := taken("a", 2031, 4, 1)
		p.Ratio = tt.ratio
		l := holding(t, map[photo.Month][]photo.Photo{april: {p}})
		got := l.Skeleton(view(t, "library"))[0].Ratios[0]
		if got != tt.want {
			t.Errorf("the ratio %v is %d, want %d", tt.ratio, got, tt.want)
		}
		if back := math.Exp2((float64(got) - 128) / 64); tt.ratio >= 0.25 && tt.ratio <= 3.96 && math.Abs(back/tt.ratio-1) > 0.0055 {
			t.Errorf("the ratio %v comes back as %v", tt.ratio, back)
		}
	}
}
