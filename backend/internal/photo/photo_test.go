package photo_test

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/babarot/minifoto/backend/internal/photo"
)

// TestPhotoIsEqualAfterItWasWritten holds what the comment on Photo says:
// a list read back from a file must not look like one that changed.
func TestPhotoIsEqualAfterItWasWritten(t *testing.T) {
	want := photo.Photo{
		ID:        "00000001-0000-4000-8000-000000000001",
		Local:     time.Date(2031, 4, 1, 0, 30, 0, 120e6, time.UTC),
		Added:     time.UnixMilli(1933000000123).UTC(),
		Ratio:     1.333,
		Thumbhash: "AAAA",
		Loved:     true,
		Video:     true,
		Length:    1500 * time.Millisecond,
		City:      "Northhaven",
		Located:   true,
		Lat:       -41.25,
		Lon:       -120.5,
	}
	b, err := json.Marshal(want)
	if err != nil {
		t.Fatal(err)
	}
	var got photo.Photo
	if err := json.Unmarshal(b, &got); err != nil {
		t.Fatal(err)
	}
	if got != want {
		t.Errorf("got %+v, want %+v", got, want)
	}
}
