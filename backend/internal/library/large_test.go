package library_test

import (
	"bytes"
	"compress/gzip"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"math"
	"math/rand/v2"
	"sync"
	"testing"
	"time"

	"github.com/babarot/minifoto/backend/internal/library"
	"github.com/babarot/minifoto/backend/internal/photo"
)

const largeCount = 200_000

// large is a made-up library of fifteen years: many days without a photo,
// and a few with hundreds.
var large = sync.OnceValue(func() map[photo.Month][]photo.Photo {
	rnd := rand.New(rand.NewPCG(7, 7))
	const days = 15 * 365
	weights, sum := make([]float64, days), 0.0
	for d := range weights {
		if rnd.Float64() >= 0.45 {
			weights[d] = math.Pow(rnd.Float64(), 5)*300 + 1
			sum += weights[d]
		}
	}
	months, left := map[photo.Month][]photo.Photo{}, largeCount
	for d, w := range weights {
		n := min(left, int(math.Round(w/sum*largeCount)))
		if d == days-1 {
			n = left
		}
		left -= n
		day := time.Date(2040, 1, 1, 12, 0, 0, 0, time.UTC).AddDate(0, 0, -d)
		m := photo.Month(day.Format("2006-01"))
		for range n {
			hash := make([]byte, 28)
			for i := range hash {
				hash[i] = byte(rnd.Uint32())
			}
			p := photo.Photo{
				ID:        photo.ID(fmt.Sprintf("%08x-0000-4000-8000-%012x", rnd.Uint32(), rnd.Uint64N(1<<48))),
				Local:     day,
				Added:     day.Add(time.Duration(rnd.IntN(1e6)) * time.Millisecond),
				Ratio:     []float64{1.5, 0.667, 1.333, 0.75, 1.778, 0.563}[rnd.IntN(6)],
				Thumbhash: base64.StdEncoding.EncodeToString(hash),
				Loved:     rnd.Float64() < 0.05,
				Located:   true,
				Lat:       -45 + rnd.Float64(),
				Lon:       -120 + rnd.Float64(),
			}
			if rnd.IntN(2) == 0 {
				p.City = "Quillmere"
			}
			months[m] = append(months[m], p)
		}
	}
	return months
})

func largeLoads() []library.Load {
	var loads []library.Load
	for m, photos := range large() {
		loads = append(loads, library.Load{Month: m, Photos: photos})
	}
	return loads
}

func largeLibrary(tb testing.TB) *library.Library {
	tb.Helper()
	l := library.New("1")
	if stale := l.Replace(largeLoads()); len(stale) > 0 {
		tb.Fatalf("Replace refused %v", stale)
	}
	return l
}

// packed is the size of a skeleton on its way to the browser.
func packed(tb testing.TB, bones []library.Bone) int {
	tb.Helper()
	type month struct {
		M string   `json:"m"`
		V string   `json:"v"`
		D [][2]int `json:"d"`
	}
	var body struct {
		Months []month `json:"months"`
		Ratios []byte  `json:"ratios"`
	}
	for _, b := range bones {
		m := month{M: string(b.Month), V: b.Version}
		for _, d := range b.Days {
			m.D = append(m.D, [2]int{d.Day, d.Count})
		}
		body.Months = append(body.Months, m)
		body.Ratios = append(body.Ratios, b.Ratios...)
	}
	var buf bytes.Buffer
	z := gzip.NewWriter(&buf)
	if err := json.NewEncoder(z).Encode(body); err != nil {
		tb.Fatal(err)
	}
	if err := z.Close(); err != nil {
		tb.Fatal(err)
	}
	return buf.Len()
}

// TestSkeletonOfALargeLibraryIsSmall: the screen reads it each time it opens.
func TestSkeletonOfALargeLibraryIsSmall(t *testing.T) {
	bones := largeLibrary(t).Skeleton(view(t, "library"))
	n := 0
	for _, b := range bones {
		n += len(b.Ratios)
	}
	equal(t, "photos", n, largeCount)
	size := packed(t, bones)
	t.Logf("%d photos in %d months: %d bytes", n, len(bones), size)
	if size > 125_000 {
		t.Errorf("the skeleton is %d bytes, want at most 125000", size)
	}
}

func BenchmarkReplaceEverything(b *testing.B) {
	loads := largeLoads()
	for b.Loop() {
		library.New("1").Replace(loads)
	}
}

func BenchmarkSkeleton(b *testing.B) {
	l := largeLibrary(b)
	for _, key := range []string{"library", "loved", "recent", "place:Quillmere", "area:-180,-90,180,90"} {
		v, _ := library.ParseView(key)
		b.Run(key, func(b *testing.B) {
			for b.Loop() {
				l.Skeleton(v)
			}
			b.ReportMetric(float64(packed(b, l.Skeleton(v))), "gzip-bytes")
		})
	}
}

func BenchmarkMonth(b *testing.B) {
	l := largeLibrary(b)
	for _, key := range []string{"library", "loved", "recent", "place:Quillmere"} {
		v, _ := library.ParseView(key)
		largest := l.Skeleton(v)[0]
		for _, bone := range l.Skeleton(v) {
			if len(bone.Ratios) > len(largest.Ratios) {
				largest = bone
			}
		}
		b.Run(key, func(b *testing.B) {
			for b.Loop() {
				if _, ok := l.Month(v, largest.Month, largest.Version); !ok {
					b.Fatal("refused")
				}
			}
			b.ReportMetric(float64(len(largest.Ratios)), "photos")
		})
	}
}
