package immichtest

import (
	"fmt"
	"math/rand/v2"
	"time"
)

// Set names photos to start with.
type Set string

// The sets there are. Each is the same every time.
const (
	// Empty has no photos.
	Empty Set = "empty"
	// Ordinary has some of everything: videos, tall and wide photos, files
	// that browsers do not show, some from other time zones, some with a
	// place.
	Ordinary Set = "ordinary"
	// Plain is Ordinary where nobody knows where a photo was taken.
	Plain Set = "plain"
	// Large has 200,000 photos over ten years.
	Large Set = "large"
)

// Named gives the set with a name, if there is one.
func Named(name string) (Set, bool) {
	switch s := Set(name); s {
	case Empty, Ordinary, Plain, Large:
		return s, true
	}
	return "", false
}

// Photos gives the photos of a set. It panics when there is no such set.
func Photos(s Set) []Photo {
	switch s {
	case Empty:
		return nil
	case Ordinary:
		return generate(420, 14)
	case Plain:
		photos := generate(420, 14)
		for i := range photos {
			photos[i].City, photos[i].Located, photos[i].Lat, photos[i].Lon = "", false, 0, 0
		}
		return photos
	case Large:
		return generate(200_000, 120)
	}
	panic("immichtest: no set named " + string(s))
}

// towns are on no map, and lie in the middle of the South Pacific.
var towns = []struct {
	name     string
	lat, lon float64
}{
	{"Ostmere", -48.5, -123.5},
	{"Quorrin", -47.25, -121},
	{"Zelbury", -46, -125.5},
	{"Tharnholt", -49.75, -127},
	{"Pellimoor", -45.5, -119.25},
	{"Vantrisk", -44.25, -122.75},
	{"Mirrowdale", -50.5, -120.5},
	{"Yssendorp", -47.75, -129},
}

var shapes = [][2]int{{4000, 3000}, {4000, 3000}, {3000, 4000}, {3000, 4000}, {1920, 1080}, {1080, 1920}, {3000, 3000}, {9000, 2000}}

var offsets = []time.Duration{
	9 * time.Hour, 9 * time.Hour, 9 * time.Hour, 0, -5 * time.Hour, 5*time.Hour + 30*time.Minute, -9*time.Hour - 45*time.Minute,
}

// extension is that of the file of photo i. Some are of a kind that not every
// browser shows, or none does.
func extension(i int, video bool) string {
	switch {
	case video:
		return ".webm"
	case i%20 == 7:
		return ".heic"
	case i%70 == 9:
		return ".dng"
	}
	return ".jpg"
}

// generate makes count photos, spread over months that end with December
// 2021. What it makes depends on nothing but its arguments.
func generate(count, months int) []Photo {
	random := rand.New(rand.NewPCG(1, 2))
	first := time.Date(2022, time.Month(1-months), 1, 0, 0, 0, 0, time.UTC)
	photos := make([]Photo, count)
	for i := range photos {
		month := first.AddDate(0, i*months/count, 0)
		wall := month.Add(time.Duration(random.Int64N(month.AddDate(0, 1, 0).Sub(month).Milliseconds())) * time.Millisecond)
		offset := offsets[random.IntN(len(offsets))]
		if i%50 == 0 {
			// Half past midnight on the first, which in UTC is the month before
			wall, offset = month.Add(30*time.Minute), 9*time.Hour
		}
		shape := shapes[random.IntN(len(shapes))]
		p := Photo{
			ID:       fmt.Sprintf("%08x-0000-4000-8000-%012x", i+1, i+1),
			Taken:    wall.Add(-offset),
			Offset:   offset,
			Width:    shape[0],
			Height:   shape[1],
			Favorite: random.IntN(12) == 0,
		}
		if random.IntN(15) == 0 {
			p.Video, p.Length = true, time.Duration(1+random.IntN(180_000))*time.Millisecond
		}
		p.FileName = fmt.Sprintf("made-up-%06d%s", i+1, extension(i, p.Video))
		if random.IntN(3) > 0 {
			town := towns[random.IntN(len(towns))]
			p.City, p.Located = town.name, true
			p.Lat, p.Lon = town.lat+random.Float64()/10, town.lon+random.Float64()/10
		}
		p.Added = p.Taken.Add(24 * time.Hour)
		p.Updated = p.Added
		photos[i] = p
	}
	return photos
}
