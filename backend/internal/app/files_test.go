package app

import (
	"io"
	"log/slog"
	"maps"
	"mime"
	"net/http"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/babarot/minifoto/backend/internal/config"
	"github.com/babarot/minifoto/backend/internal/immichtest"
)

const (
	aPhoto = "00000001-0000-4000-8000-000000000001"
	aVideo = "00000002-0000-4000-8000-000000000002"
	aPage  = "00000003-0000-4000-8000-000000000003"
	nobody = "00000004-0000-4000-8000-000000000004"
)

// journal is a log that is written to and read at once.
type journal struct {
	mu sync.Mutex
	b  strings.Builder
}

func (j *journal) Write(p []byte) (int, error) {
	j.mu.Lock()
	defer j.mu.Unlock()
	return j.b.Write(p)
}

func (j *journal) String() string {
	j.mu.Lock()
	defer j.mu.Unlock()
	return j.b.String()
}

// withFiles runs minifoto in front of an Immich, and gives the URL of the
// photos.
func withFiles(t *testing.T, photos ...immichtest.Photo) (immich *immichtest.Immich, at string, log *journal) {
	t.Helper()
	immich, log = immichtest.Start(immichtest.Options{Photos: photos}), &journal{}
	t.Cleanup(immich.Close)
	api, _ := start(t, Options{
		Config: config.Config{ImmichURL: immich.URL(), ImmichKey: config.NewSecret(immichtest.Key)},
		Dirs:   Dirs{Cache: t.TempDir()},
		Log:    slog.New(slog.NewTextHandler(log, &slog.HandlerOptions{Level: slog.LevelDebug})),
	})
	return immich, api + "photo/", log
}

func fetchPart(t *testing.T, at, part string) (*http.Response, string) {
	t.Helper()
	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, at, nil)
	if err != nil {
		t.Fatal(err)
	}
	if part != "" {
		req.Header.Set("Range", part)
	}
	r, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = r.Body.Close() }()
	b, err := io.ReadAll(r.Body)
	if err != nil {
		t.Fatal(err)
	}
	return r, string(b)
}

// TestAVideoIsPlayed asks as Safari does for a video of some size: the first
// two bytes, everything, the index at the end, and what is played next.
func TestAVideoIsPlayed(t *testing.T) {
	const last = 299_999
	var content strings.Builder
	for i := range last + 1 {
		content.WriteByte(byte(i * i >> 3))
	}
	whole := content.String()
	_, at, _ := withFiles(t, immichtest.Photo{ID: aVideo, FileName: "made-up-name.mp4", Video: true, File: whole})
	at += aVideo + "/video"
	for _, tt := range []struct{ ask, of, content string }{
		{"bytes=0-1", "bytes 0-1/300000", whole[:2]},
		{"bytes=0-299999", "bytes 0-299999/300000", whole},
		{"bytes=290000-299999", "bytes 290000-299999/300000", whole[290_000:]},
		{"bytes=65536-131071", "bytes 65536-131071/300000", whole[65_536:131_072]},
		{"bytes=200000-", "bytes 200000-299999/300000", whole[200_000:]},
		{"bytes=299999-400000", "bytes 299999-299999/300000", whole[last:]},
	} {
		r, got := fetchPart(t, at, tt.ask)
		if r.StatusCode != http.StatusPartialContent || r.Header.Get("Content-Range") != tt.of || got != tt.content ||
			r.ContentLength != int64(len(tt.content)) || r.Header.Get("Content-Type") != "video/mp4" {
			t.Errorf("%s: %d, %d bytes of %q", tt.ask, r.StatusCode, len(got), r.Header.Get("Content-Range"))
		}
	}
	for _, ask := range []string{"", "bytes=-10", "bytes=0-1,5-6", "bytes=5-1", "junk"} {
		if r, got := fetchPart(t, at, ask); r.StatusCode != http.StatusOK || got != whole || r.Header.Get("Content-Range") != "" {
			t.Errorf("%q: %d, %d bytes", ask, r.StatusCode, len(got))
		}
	}
	for _, ask := range []string{"bytes=300000-", "bytes=300000-300001", "bytes=9223372036854775807-"} {
		r, got := fetchPart(t, at, ask)
		if r.StatusCode != http.StatusRequestedRangeNotSatisfiable || r.Header.Get("Content-Range") != "bytes */300000" ||
			got != `{"code":"no_such_range"}`+"\n" {
			t.Errorf("%s: %d, %q, %s", ask, r.StatusCode, r.Header.Get("Content-Range"), got)
		}
	}
}

func TestFilesOfImmich(t *testing.T) {
	const name = "made-up \"name\";\r\n \u5199\u771f.svg"
	immich, at, log := withFiles(t,
		immichtest.Photo{
			ID: aPhoto, FileName: "made-up-name.jpg", Width: 60, Height: 40, City: "Ostmere", Located: true, Lat: -48.625, Lon: -123.375,
		},
		immichtest.Photo{ID: aVideo, FileName: "made-up-name.webm", Video: true, Width: 320, Height: 180},
		immichtest.Photo{ID: aPage, FileName: name},
	)
	safe := []string{
		"Cache-Control", "Content-Length", "Content-Security-Policy", "Content-Type", "Date",
		"Referrer-Policy", "X-Content-Type-Options", "X-Minifoto-Build",
	}
	want := func(when, path string, code int, mediaType string, more ...string) (*http.Response, string) {
		t.Helper()
		r, body := fetchPart(t, at+path, "")
		if r.StatusCode != code || r.Header.Get("Content-Type") != mediaType || r.Header.Get("Cache-Control") != "no-store" {
			t.Errorf("%s: %d, %s, %s", when, r.StatusCode, r.Header.Get("Content-Type"), r.Header.Get("Cache-Control"))
		}
		known := slices.Sorted(slices.Values(slices.Concat(safe, more)))
		if code != http.StatusOK || strings.HasSuffix(path, "/info") {
			// JSON may come in another form
			known = slices.Sorted(slices.Values(append(known, "Vary")))
		}
		if names := slices.Sorted(maps.Keys(r.Header)); !slices.Equal(names, known) {
			t.Errorf("%s: headers %q, want %q", when, names, known)
		}
		return r, body
	}
	saved := func(when, path, mediaType, name string) {
		t.Helper()
		r, _ := want(when, path, 200, mediaType, "Content-Disposition")
		kind, params, err := mime.ParseMediaType(r.Header.Get("Content-Disposition"))
		if err != nil || kind != "attachment" || params["filename"] != name {
			t.Errorf("%s: %s with %q, %v", when, kind, params, err)
		}
	}

	want("a photo", aPhoto+"/original", 200, "image/jpeg")
	want("a video", aVideo+"/video", 200, "video/webm", "Accept-Ranges")
	saved("a photo to save", aPhoto+"/download", "image/jpeg", "made-up-name.jpg")
	saved("a video to save", aVideo+"/download", "video/webm", "made-up-name.webm")
	saved("a page to save", aPage+"/download", "application/octet-stream", "made-up \"name\";__ \u5199\u771f.svg")
	if _, body := want("about a photo", aPhoto+"/info", 200, "application/json"); body != `{"type":"image/jpeg","width":60,"height":40,"name":"made-up-name.jpg"}`+"\n" {
		t.Errorf("about a photo: %s", body)
	}
	want("about a page", aPage+"/info", 200, "application/json")
	if got := log.String(); strings.Contains(got, "WARN") {
		t.Errorf("logged %s", got)
	}

	ways := []string{"original", "video", "download", "info"}
	want("a page to look at", aPage+"/original", 404, "application/json")
	want("a video to look at", aVideo+"/original", 404, "application/json")
	want("a photo to play", aPhoto+"/video", 404, "application/json")
	for _, way := range ways {
		for _, id := range []string{nobody, "x", strings.ToUpper(nobody) + "A", "..%2F" + aPhoto} {
			if _, body := want("the "+way+" of "+id, id+"/"+way, 404, "application/json"); body != `{"code":"no_picture"}`+"\n" {
				t.Errorf("the %s of %s: %s", way, id, body)
			}
		}
	}

	immich.Stop()
	for _, way := range ways {
		if _, body := want("while Immich is down, "+way, aVideo+"/"+way, 502, "application/json"); body != `{"code":"immich_failed"}`+"\n" {
			t.Errorf("while Immich is down: %s", body)
		}
		if r, _ := fetchPart(t, at+aVideo+"/"+way, "bytes=54321-"); r.StatusCode != 502 {
			t.Errorf("a part while Immich is down: %d", r.StatusCode)
		}
	}
	got := log.String()
	if !strings.Contains(got, "no picture from Immich") {
		t.Errorf("the failures are not in the log: %s", got)
	}
	for _, secret := range []string{aPhoto, aVideo, aPage, "made-up", "Ostmere", "48.625", "Made-up Person", "54321", "test-token", immich.URL()} {
		if strings.Contains(got, secret) {
			t.Errorf("%q is in the log: %s", secret, got)
		}
	}
}

// TestFilesOutsideTheLibrary has what is in the trash and in the archive come
// as the small pictures of it do: a photo is still shown while its deletion
// can be taken back.
func TestFilesOutsideTheLibrary(t *testing.T) {
	_, at, _ := withFiles(t,
		immichtest.Photo{ID: aPhoto, FileName: "a.webm", Video: true, Trashed: true},
		immichtest.Photo{ID: aVideo, FileName: "b.webm", Video: true, Archived: true},
		immichtest.Photo{ID: aPage, FileName: "c.jpg", Width: 60, Height: 40, Trashed: true},
	)
	if r, _ := fetchPart(t, at+aPage+"/original", ""); r.StatusCode != http.StatusOK {
		t.Errorf("the original: %d", r.StatusCode)
	}
	for _, id := range []string{aPhoto, aVideo} {
		for _, way := range []string{"thumb", "preview", "video", "download", "info"} {
			if r, _ := fetchPart(t, at+id+"/"+way, ""); r.StatusCode != http.StatusOK {
				t.Errorf("the %s of %s: %d", way, id, r.StatusCode)
			}
		}
	}
}

// TestLeavingAVideoEndsItInImmich leaves in the middle of a video that is
// larger than what fits on the way.
func TestLeavingAVideoEndsItInImmich(t *testing.T) {
	immich, at, log := withFiles(t, immichtest.Photo{
		ID: aVideo, FileName: "a.mp4", Video: true, File: strings.Repeat("0123456789abcdef", 4<<20),
	})
	for _, way := range []string{"video", "download"} {
		r, err := http.Get(at + aVideo + "/" + way)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := io.ReadFull(r.Body, make([]byte, 100_000)); err != nil {
			t.Fatal(err)
		}
		if immich.Answering() == 0 {
			t.Errorf("%s: Immich sent all of it, though nobody reads", way)
		}
		_ = r.Body.Close()
		for end := time.Now().Add(20 * time.Second); immich.Answering() > 0; time.Sleep(5 * time.Millisecond) {
			if time.Now().After(end) {
				t.Fatalf("%s: Immich still sends", way)
			}
		}
	}
	if got := log.String(); strings.Contains(got, "WARN") {
		t.Errorf("logged %s", got)
	}
}
