package library

import (
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"math"
	"slices"

	"github.com/babarot/minifoto/backend/internal/photo"
)

// Bone is what the skeleton says of one month.
type Bone struct {
	Month photo.Month
	// Version stands for the content of the month: the same content has the
	// same version, also after a restart.
	Version string
	// Days are in the order of the photos. There are none for the recently
	// added, whose order does not keep days together.
	Days []Day
	// Ratios has one byte for each photo, and its length is how many there
	// are. The byte b stands for the width divided by the height, as
	//
	//	2 ^ ((b - 128) / 64)
	//
	// A square is 128. The steps are about 1.1%, the same for tall and for
	// wide photos, and the ends are 0.25 and 3.96: what is narrower or wider
	// gets the end. The screen lays photos out by this number alone. With the
	// exact ratio of the photo in some places, rows would move once a month
	// has been read.
	Ratios []byte
}

// Day is a run of photos that were taken on the same day of the month.
type Day struct{ Day, Count int }

// Skeleton is what a view has, the latest month first.
func (l *Library) Skeleton(v View) []Bone {
	bones := []Bone{}
	for _, m := range l.choose(v, l.now()) {
		b := m.bone
		b.Days, b.Ratios = slices.Clone(b.Days), slices.Clone(b.Ratios)
		bones = append(bones, b)
	}
	return bones
}

// Month is what a view has in a month. It is false if version is not, or no
// longer, the one it has: browsers keep the answer to a version for a year,
// so nothing else may be given for it.
func (l *Library) Month(v View, name photo.Month, version string) ([]photo.Photo, bool) {
	months := l.now()
	if !v.recent {
		i := slices.IndexFunc(months, func(m *month) bool { return m.bone.Month == name })
		if i < 0 {
			return nil, false
		}
		months = months[i : i+1]
	}
	for _, m := range l.choose(v, months) {
		if m.bone.Month == name && m.bone.Version == version {
			return slices.Clone(m.photos), true
		}
	}
	return nil, false
}

// build makes a month of photos, which it keeps.
func (l *Library) build(name photo.Month, photos []photo.Photo) *month {
	b := Bone{Month: name, Version: l.version(photos), Days: []Day{}, Ratios: make([]byte, len(photos))}
	for i := range photos {
		b.Ratios[i] = ratioByte(photos[i].Ratio)
		// The version does not know of time zones, so the day must not either
		day := photos[i].Local.UTC().Day()
		if n := len(b.Days); n > 0 && b.Days[n-1].Day == day {
			b.Days[n-1].Count++
		} else {
			b.Days = append(b.Days, Day{Day: day, Count: 1})
		}
	}
	return &month{bone: b, photos: photos}
}

// ratioByte is explained at Bone.Ratios.
func ratioByte(ratio float64) byte {
	switch b := math.Round(64*math.Log2(ratio)) + 128; {
	case b >= 255:
		return 255
	case b > 0:
		return byte(b)
	default:
		return 0
	}
}

// version is a hash of everything about the photos and their order. It takes
// in every field, needed on the screen or not: one that was left out would be
// wrong in browsers for a year, and one too many costs reading a month again.
func (l *Library) version(photos []photo.Photo) string {
	h := sha256.New()
	buf := appendText(nil, l.shape)
	for i := range photos {
		p := &photos[i]
		buf = appendText(buf, string(p.ID))
		buf = appendNumber(buf, uint64(p.Local.UnixMilli()))
		buf = appendNumber(buf, uint64(p.Added.UnixMilli()))
		buf = appendNumber(buf, math.Float64bits(p.Ratio))
		buf = appendText(buf, p.Thumbhash)
		buf = appendBool(buf, p.Loved)
		buf = appendBool(buf, p.Video)
		buf = appendNumber(buf, uint64(p.Length))
		buf = appendText(buf, p.City)
		buf = appendBool(buf, p.Located)
		buf = appendNumber(buf, math.Float64bits(p.Lat))
		buf = appendNumber(buf, math.Float64bits(p.Lon))
		h.Write(buf)
		buf = buf[:0]
	}
	return hex.EncodeToString(h.Sum(nil)[:16])
}

// appendText writes the length first. Without it, two texts in a row would
// look the same wherever the first one ends.
func appendText(b []byte, s string) []byte {
	return append(appendNumber(b, uint64(len(s))), s...)
}

func appendNumber(b []byte, n uint64) []byte { return binary.BigEndian.AppendUint64(b, n) }

func appendBool(b []byte, v bool) []byte {
	if v {
		return append(b, 1)
	}
	return append(b, 0)
}
