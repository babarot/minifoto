// Package photo has the types of what minifoto shows. It does nothing with
// them, so that every other package can use it.
package photo

import (
	"io"
	"time"
)

// ID names a photo or a video.
type ID string

// Photo is one photo or video of the library. Its times are in UTC and in
// whole milliseconds, so that two with the same content are equal by ==,
// also after one was written to a file and read again.
type Photo struct {
	ID ID
	// Local is what a clock on the wall showed when it was taken, written
	// as if it were UTC. It is for dates and times on the screen, and is not
	// a moment to compare with another clock.
	Local time.Time
	// Added is the moment it came into the library.
	Added time.Time
	// Ratio is the width divided by the height, and always more than zero.
	// It is 1 until the file has been read.
	Ratio float64
	// Thumbhash is a tiny picture to show until the real one is there, in
	// base64. It is empty until the thumbnails are made.
	Thumbhash string
	Loved     bool
	Video     bool
	// Length is how long a video is, and zero when that is not known.
	Length time.Duration
	// City is where it was taken, in English, or empty.
	City string
	// Located tells whether Lat and Lon hold where it was taken: zero is a
	// place as well.
	Located  bool
	Lat, Lon float64
}

// Month names a month such as "2031-04". Months sort as strings do.
type Month string

// MonthCount is how many photos a month has.
type MonthCount struct {
	Month Month
	Count int
}

// Change is a photo that changed. It may be in the trash or in the archive
// by now, so what the month holds is known only by reading the month.
type Change struct {
	ID ID
	// Updated is the moment of the last change, by the clock of Immich.
	Updated time.Time
	// Month is where it is now, if it is in the library at all.
	Month Month
}

// Image is a picture that is still being received. Whoever gets it closes
// Body.
type Image struct {
	// Type is the media type, such as image/webp.
	Type string
	// Size is the number of bytes, or -1 when it is not known.
	Size int64
	Body io.ReadCloser
}
