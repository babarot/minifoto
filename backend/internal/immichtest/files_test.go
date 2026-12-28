package immichtest_test

import (
	"bytes"
	"encoding/json"
	"image/jpeg"
	"io"
	"net/http"
	"path"
	"strings"
	"testing"

	"github.com/babarot/minifoto/backend/internal/immichtest"
)

// file asks for one, with a Range if there is any.
func file(t *testing.T, f *immichtest.Immich, path, part string) (*http.Response, string) {
	t.Helper()
	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, f.URL()+path, nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("x-api-key", immichtest.Key)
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

func TestOriginals(t *testing.T) {
	const svg = `<svg xmlns="http://www.w3.org/2000/svg"><script>`
	for _, tt := range []struct {
		name, query string
		photo       immichtest.Photo
		mediaType   string
		disposition string
		// width is that of a picture, and start how any other file begins.
		width int
		start string
	}{
		{"a picture", "", immichtest.Photo{FileName: "a.jpg", Width: 600, Height: 400}, "image/jpeg", "a.jpg", 600, ""},
		{"a picture turned in Immich", "?edited=true", immichtest.Photo{FileName: "a.jpg", Width: 600, Height: 400, Edited: true}, "image/jpeg", "a.jpeg", 600, ""},
		{"the one before that", "", immichtest.Photo{FileName: "a.jpg", Width: 600, Height: 400, Edited: true}, "image/jpeg", "a.jpg", 400, ""},
		{"a HEIC", "?edited=true", immichtest.Photo{FileName: "a.HEIC", Width: 600, Height: 400}, "image/heic", "a.HEIC", 0, "\x00\x00\x00\x18ftypheic"},
		{"a raw one", "", immichtest.Photo{FileName: "a.dng"}, "image/dng", "a.dng", 0, "II*\x00"},
		{"an SVG", "", immichtest.Photo{FileName: "a.svg"}, "image/svg", "a.svg", 0, svg},
		{"a video", "", immichtest.Photo{FileName: "a.webm", Video: true}, "video/webm", "a.webm", 0, "\x1a\x45\xdf\xa3"},
		{"a file Immich does not know", "", immichtest.Photo{FileName: "a.html", File: "<html>"}, "application/octet-stream", "a.html", 0, "<html>"},
		{"a name to escape", "", immichtest.Photo{FileName: "a \"b\"; c.jpg", File: "x"}, "image/jpeg", "a%20%22b%22%3B%20c.jpg", 0, "x"},
	} {
		tt.photo.ID = first
		f := start(t, immichtest.Options{Photos: []immichtest.Photo{tt.photo}})
		r, body := file(t, f, "/api/assets/"+first+"/original"+tt.query, "")
		if r.StatusCode != http.StatusOK || r.Header.Get("Content-Type") != tt.mediaType {
			t.Errorf("%s: %d, %s", tt.name, r.StatusCode, r.Header.Get("Content-Type"))
		}
		if got := r.Header.Get("Content-Disposition"); got != "inline; filename*=UTF-8''"+tt.disposition {
			t.Errorf("%s: %s", tt.name, got)
		}
		if tt.width == 0 {
			if !strings.HasPrefix(body, tt.start) {
				t.Errorf("%s: begins with %.40q", tt.name, body)
			}
		} else if c, err := jpeg.DecodeConfig(strings.NewReader(body)); err != nil || c.Width != tt.width {
			t.Errorf("%s: %d wide, %v, want %d", tt.name, c.Width, err, tt.width)
		}
	}
}

func TestPlayback(t *testing.T) {
	f := start(t, immichtest.Options{Photos: []immichtest.Photo{
		{ID: first, FileName: "a.webm", Video: true, File: "0123456789"},
		{ID: second, FileName: "a.jpg"},
	}})
	at := "/api/assets/" + first + "/video/playback"
	for _, tt := range []struct {
		part        string
		code        int
		content, of string
	}{
		{"", 200, "0123456789", ""},
		{"bytes=0-1", 206, "01", "bytes 0-1/10"},
		{"bytes=4-", 206, "456789", "bytes 4-9/10"},
		{"bytes=8-99", 206, "89", "bytes 8-9/10"},
		// Immich turns the 416 into a 404, and leaves this behind
		{"bytes=10-", 404, `{"message":"Not Found"}` + "\n", "bytes */10"},
		{"bytes=5-4", 404, `{"message":"Not Found"}` + "\n", "bytes */10"},
	} {
		r, body := file(t, f, at, tt.part)
		if r.StatusCode != tt.code || body != tt.content || r.Header.Get("Content-Range") != tt.of {
			t.Errorf("%q: %d %q of %q", tt.part, r.StatusCode, body, r.Header.Get("Content-Range"))
		}
	}
	for part, code := range map[string]int{"bytes=-5": 501, "bytes=0-1,4-5": 501, "lines=1-2": 501} {
		if r, _ := file(t, f, at, part); r.StatusCode != code {
			t.Errorf("%q: %d, want %d", part, r.StatusCode, code)
		}
	}
	if r, _ := file(t, f, "/api/assets/"+second+"/video/playback", ""); r.StatusCode != 404 {
		t.Errorf("the video of a picture: %d", r.StatusCode)
	}
}

func TestAsset(t *testing.T) {
	f := start(t, immichtest.Options{Photos: []immichtest.Photo{
		{ID: first, FileName: "a.heic", Width: 600, Height: 400, City: "Ostmere", Located: true, Lat: -48.5, Lon: 1},
		{ID: second, FileName: "b.svg"},
	}})
	type asset struct {
		OriginalFileName, OriginalMimeType, OriginalPath string
		Width, Height                                    *int
		ExifInfo                                         struct{ City *string }
	}
	read := func(id string) (a asset) {
		t.Helper()
		code, body := ask(t, f, http.MethodGet, "/api/assets/"+id, "")
		if err := json.Unmarshal([]byte(body), &a); err != nil || code != http.StatusOK {
			t.Fatalf("%d, %v", code, err)
		}
		return a
	}
	if a := read(first); a.OriginalFileName != "a.heic" || a.OriginalMimeType != "image/heic" || *a.Width != 600 || *a.Height != 400 ||
		a.OriginalPath == "" || a.ExifInfo.City == nil {
		t.Errorf("got %+v", a)
	}
	if a := read(second); a.OriginalMimeType != "image/svg" || a.Width != nil || a.Height != nil {
		t.Errorf("got %+v", a)
	}
}

// TestFilesOutsideTheLibrary has what Immich gives of a photo in the trash or
// the archive, which is all of it, and of one that is not there.
func TestFilesOutsideTheLibrary(t *testing.T) {
	f := start(t, immichtest.Options{Photos: []immichtest.Photo{
		{ID: first, FileName: "a.webm", Video: true, Trashed: true}, {ID: second, FileName: "b.webm", Video: true, Archived: true},
	}})
	for _, what := range []string{"", "/original", "/video/playback", "/thumbnail"} {
		for id, code := range map[string]int{first: 200, second: 200, third: 400, "x": 400} {
			if got, _ := ask(t, f, http.MethodGet, "/api/assets/"+id+what, ""); got != code {
				t.Errorf("%s%s: %d, want %d", id, what, got, code)
			}
		}
	}
	for _, path := range []string{"/original?size=preview", "/video/playback?edited=true", "?slug=x"} {
		if got, _ := ask(t, f, http.MethodGet, "/api/assets/"+first+path, ""); got != 501 {
			t.Errorf("%s: %d, want 501", path, got)
		}
	}
}

// TestSetsHaveEveryKindOfFile looks for what the screen of a photo has to
// cope with.
func TestSetsHaveEveryKindOfFile(t *testing.T) {
	for _, set := range []immichtest.Set{immichtest.Ordinary, immichtest.Plain} {
		found := map[string]int{}
		for _, p := range immichtest.Photos(set) {
			ext := path.Ext(p.FileName)
			if p.Video != (ext == ".webm") {
				t.Errorf("%s, a video: %v", p.FileName, p.Video)
			}
			found[ext]++
			if !p.Video && p.Height > p.Width {
				found["tall"]++
			}
			if !p.Video && p.Width > p.Height {
				found["wide"]++
			}
		}
		for _, kind := range []string{".jpg", ".webm", ".heic", ".dng", "tall", "wide"} {
			if found[kind] == 0 {
				t.Errorf("%s has no %s: %v", set, kind, found)
			}
		}
	}
}

func TestTheMadeUpVideoIsWebM(t *testing.T) {
	f := start(t, immichtest.Options{Photos: []immichtest.Photo{{ID: first, FileName: "a.webm", Video: true}}})
	r, body := file(t, f, "/api/assets/"+first+"/video/playback", "")
	if r.Header.Get("Content-Type") != "video/webm" || !bytes.Contains([]byte(body), []byte("V_VP8")) {
		t.Errorf("%s, %d bytes", r.Header.Get("Content-Type"), len(body))
	}
}
