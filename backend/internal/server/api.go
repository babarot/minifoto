package server

// The types in this file are what the API answers with. tygo writes them
// into frontend/src/api/gen for the UI (mise run types), so a slice must never be
// answered as null: make it, even when it is empty.

// Failure is the answer to a request that failed. It holds no words for the
// screen: the UI has them, in the language of the reader.
type Failure struct {
	Code FailureCode `json:"code"`
}

// FailureCode names why a request failed.
type FailureCode string

// The reasons a request fails.
const (
	// NoSuchAPI is for a path or a method the API does not have.
	NoSuchAPI FailureCode = "no_such_api"
	// NotFromUI is for a change asked for without the header the UI sends.
	NotFromUI FailureCode = "not_from_ui"
	// NoPicture is for a picture or a video that is not made yet, a photo
	// that is not there, or a file of a kind that is only given to be saved.
	NoPicture FailureCode = "no_picture"
	// ImmichFailed is for what Immich did not give, as when it is down.
	ImmichFailed FailureCode = "immich_failed"
	// NoSuchView is for a name of a view that means nothing.
	NoSuchView FailureCode = "no_such_view"
	// NoSuchRange is for a part of a video that begins after its end.
	NoSuchRange FailureCode = "no_such_range"
	// OldVersion is for a month that is not, or no longer, as in the version
	// asked for. The skeleton has the one to ask for.
	OldVersion FailureCode = "old_version"
)

// Status tells whether the server is up.
type Status struct {
	// Build names the UI in the server. A page made from another build
	// loads itself again.
	Build string `json:"build"`
}

// Skeleton is what a view has, without the photos themselves. It is enough
// to know where every photo goes on the screen.
type Skeleton struct {
	// Ready is false until the list was read, from Immich or from the file
	// that keeps it for the next start. Months is empty until then, which does
	// not mean that there are no photos.
	Ready bool `json:"ready"`
	// Pictures goes into the URL of every picture, before the thumbhash.
	Pictures string `json:"pictures"`
	// Months has the latest first, and only those with photos.
	Months []SkeletonMonth `json:"months"`
}

// Go has no type for this, and a list of numbers would say less.
//
//tygo:emit
var _ = `/** A day of the month, and how many photos in a row were taken on it. */
export type DayCount = [day: number, count: number];
`

// SkeletonMonth is a month of a Skeleton.
type SkeletonMonth struct {
	// Month is a name such as 2031-04. The recently added are in the month
	// they were added, not the one they were taken in.
	Month string `json:"month"`
	// Version is to be asked for with the month.
	Version string `json:"version"`
	// Days are the days of the month, each with its number of photos, in the
	// order of the photos. The recently added have none.
	Days [][2]int `json:"days" tstype:"DayCount[]"`
	// Ratios has one byte for each photo, in base64, and its length is how
	// many there are. The byte b stands for the width divided by the height,
	// as 2 ** ((b - 128) / 64). Photos are laid out by this number alone.
	Ratios []byte `json:"ratios"`
}

// MonthShape names the form of Month and the meaning of what is in it. It is
// part of every version, so give it another name when either changes: a
// browser keeps a month for a year, and must not give one in the old form to
// a UI that reads the new one.
const MonthShape = "1"

// Month has the photos of a month in a view. Every list has one entry for
// each photo, in the same order as in the Skeleton.
type Month struct {
	IDs []string `json:"ids"`
	// Taken is what a clock on the wall showed, in milliseconds since 1970
	// as if it were UTC. Format it in UTC.
	Taken []int64 `json:"taken"`
	// Ratios are the exact ones, for a photo shown by itself.
	Ratios []float64 `json:"ratios"`
	// Thumbhashes are in base64, and empty until the pictures are made.
	Thumbhashes []string `json:"thumbhashes"`
	Loved       []bool   `json:"loved"`
	Videos      []bool   `json:"videos"`
	// Lengths are those of the videos in milliseconds, or 0 when not known.
	Lengths []int64 `json:"lengths"`
	// Cities are named as Immich does, and empty where there is none.
	Cities []string `json:"cities"`
}

// PhotoInfo is what the lists do not tell about a photo or a video.
type PhotoInfo struct {
	// Type is the media type of the file, such as image/heic, by its name.
	// Whether the browser shows an original of that type is up to the UI. It
	// may be another one than that of the original when the photo was edited
	// in Immich.
	Type string `json:"type"`
	// Width and Height are those of the picture as it is shown, or 0 when
	// they are not known.
	Width  int `json:"width"`
	Height int `json:"height"`
	// Name is the name of the file.
	Name string `json:"name"`
}
