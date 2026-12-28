package immich_test

import (
	"bytes"
	"errors"
	"image/jpeg"
	"io"
	"io/fs"
	"net/http"
	"strings"
	"testing"

	"github.com/babarot/minifoto/backend/internal/immichtest"
	"github.com/babarot/minifoto/backend/internal/photo"
)

func contentOf(t *testing.T, img photo.Image) string {
	t.Helper()
	b, err := io.ReadAll(img.Body)
	_ = img.Body.Close()
	if err != nil || img.Size != int64(len(b)) {
		t.Errorf("%d bytes, said to be %d, %v", len(b), img.Size, err)
	}
	return string(b)
}

func TestOriginals(t *testing.T) {
	const name = "a \"b\"; \r\n%41 \u5199.svg"
	_, c := start(t, immichtest.Options{Photos: []immichtest.Photo{
		{ID: first, FileName: name, File: "made up"},
		{ID: second, FileName: "a.heic", Width: 600, Height: 400, Edited: true},
	}})
	img, err := c.Original(t.Context(), first)
	if err != nil {
		t.Fatal(err)
	}
	if got := contentOf(t, img); got != "made up" || img.Type != "image/svg" || img.Name != name {
		t.Errorf("%q, %s, %q", got, img.Type, img.Name)
	}
	// What was edited is another file, with the ending of its type
	img, err = c.Original(t.Context(), second)
	if err != nil {
		t.Fatal(err)
	}
	d, err := jpeg.DecodeConfig(bytes.NewReader([]byte(contentOf(t, img))))
	if err != nil || d.Width != 600 || img.Type != "image/jpeg" || img.Name != "a.jpeg" {
		t.Errorf("%d wide, %v, %s, %q", d.Width, err, img.Type, img.Name)
	}
}

func TestNamesThatAreNone(t *testing.T) {
	for header, want := range map[string]string{
		"": "", "inline": "", "inline; filename=a.jpg": "", "inline; filename*=UTF-8''%": "",
		"inline; filename*=UTF-8''a.jpg": "a.jpg", "inline; filename*=UTF-8''a.jpg; size=1": "a.jpg", "inline; filename*=UTF-8''%FF": "\xff",
	} {
		_, c := serve(t, func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "image/jpeg")
			w.Header().Set("Content-Disposition", header)
		})
		img, err := c.Original(t.Context(), first)
		if err != nil {
			t.Fatal(err)
		}
		_ = img.Body.Close()
		if img.Name != want {
			t.Errorf("%q: %q, want %q", header, img.Name, want)
		}
	}
}

func TestAnswersThatAreNoFiles(t *testing.T) {
	for mediaType, ok := range map[string]bool{
		"image/svg": true, "video/mp4": true, "application/mxf": true, "application/octet-stream; charset=binary": true,
		"text/html": false, "application/json": false, "": false,
	} {
		_, c := serve(t, func(w http.ResponseWriter, _ *http.Request) { w.Header()["Content-Type"] = []string{mediaType} })
		img, err := c.Original(t.Context(), first)
		if err == nil {
			_ = img.Body.Close()
		}
		if (err == nil) != ok || errors.Is(err, fs.ErrNotExist) {
			t.Errorf("%q: %v", mediaType, err)
		}
	}
}

func TestVideos(t *testing.T) {
	_, c := start(t, immichtest.Options{Photos: []immichtest.Photo{
		{ID: first, FileName: "a.mp4", Video: true, File: "0123456789"}, {ID: second, FileName: "a.jpg"},
	}})
	for _, tt := range []struct {
		ask     *photo.Range
		content string
		part    *photo.Part
	}{
		{nil, "0123456789", nil},
		{&photo.Range{First: 0, Last: 1}, "01", &photo.Part{First: 0, Whole: 10}},
		{&photo.Range{First: 4, Last: -1}, "456789", &photo.Part{First: 4, Whole: 10}},
		{&photo.Range{First: 8, Last: 1<<63 - 1}, "89", &photo.Part{First: 8, Whole: 10}},
	} {
		v, err := c.Video(t.Context(), first, tt.ask)
		if err != nil {
			t.Fatal(err)
		}
		if got := contentOf(t, v.Image); got != tt.content || v.Type != "video/mp4" || (v.Part == nil) != (tt.part == nil) {
			t.Errorf("%v: %q of %s, %v", tt.ask, got, v.Type, v.Part)
		} else if v.Part != nil && *v.Part != *tt.part {
			t.Errorf("%v: %v, want %v", tt.ask, *v.Part, *tt.part)
		}
	}
	for _, from := range []int64{10, 1<<63 - 1} {
		_, err := c.Video(t.Context(), first, &photo.Range{First: from, Last: -1})
		if outside, ok := errors.AsType[*photo.OutsideError](err); !ok || outside.Whole != 10 || errors.Is(err, fs.ErrNotExist) {
			t.Errorf("from %d on: %v", from, err)
		}
	}
	for _, id := range []photo.ID{second, third, "x", first + "/../" + first} {
		for _, part := range []*photo.Range{nil, {First: 0, Last: 1}} {
			if _, err := c.Video(t.Context(), id, part); !errors.Is(err, fs.ErrNotExist) {
				t.Errorf("%s, %v: %v", id, part, err)
			}
		}
	}
}

// TestPartsThatAreOthers has an Immich, or something in front of it, that
// gives a part nobody asked for.
func TestPartsThatAreOthers(t *testing.T) {
	asked := &photo.Range{First: 2, Last: 5}
	for _, tt := range []struct {
		name, of string
		status   int
		content  string
		asked    *photo.Range
		ok       bool
	}{
		{"the part", "bytes 2-5/10", 206, "2345", asked, true},
		{"less of it", "bytes 2-3/10", 206, "23", asked, true},
		{"another start", "bytes 1-4/10", 206, "1234", asked, false},
		{"more of it", "bytes 2-6/10", 206, "23456", asked, false},
		{"another size", "bytes 2-5/10", 206, "234", asked, false},
		{"past the end", "bytes 2-5/5", 206, "2345", asked, false},
		{"backwards", "bytes 2-1/10", 206, "", asked, false},
		{"of a size nobody knows", "bytes 2-5/*", 206, "2345", asked, false},
		{"without saying which", "", 206, "2345", asked, false},
		{"numbers too large", "bytes 2-5/99999999999999999999", 206, "2345", asked, false},
		{"a part nobody asked for", "bytes 2-5/10", 206, "2345", nil, false},
		{"another status", "bytes */10", 500, "", asked, false},
	} {
		srv, c := serve(t, func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "video/mp4")
			if tt.of != "" {
				w.Header().Set("Content-Range", tt.of)
			}
			w.WriteHeader(tt.status)
			_, _ = io.WriteString(w, tt.content)
		})
		v, err := c.Video(t.Context(), first, tt.asked)
		if (err == nil) != tt.ok || errors.Is(err, fs.ErrNotExist) {
			t.Errorf("%s: %v", tt.name, err)
		}
		if err == nil {
			_ = v.Body.Close()
		}
		tellsNothing(t, tt.name, err, srv.URL)
	}
	// One that says what it means
	_, c := serve(t, func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Range", "bytes */1")
		w.WriteHeader(http.StatusRequestedRangeNotSatisfiable)
	})
	if _, err := c.Video(t.Context(), first, asked); errors.Is(err, fs.ErrNotExist) || !strings.Contains(err.Error(), "outside") {
		t.Errorf("got %v", err)
	}
	// And one that does not say where the video ends
	_, c = serve(t, func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusRequestedRangeNotSatisfiable) })
	if _, err := c.Video(t.Context(), first, asked); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("got %v", err)
	}
}

func TestInfo(t *testing.T) {
	_, c := start(t, immichtest.Options{Photos: []immichtest.Photo{
		{ID: first, FileName: "a.heic", Width: 600, Height: 400, City: "Ostmere", Located: true, Lat: 1, Lon: 1},
		{ID: second, FileName: "b.xyz"},
	}})
	for id, want := range map[photo.ID]photo.Info{
		first:  {Type: "image/heic", Width: 600, Height: 400, Name: "a.heic"},
		second: {Type: "application/octet-stream", Name: "b.xyz"},
	} {
		if got, err := c.Info(t.Context(), id); err != nil || got != want {
			t.Errorf("%+v, %v, want %+v", got, err, want)
		}
	}
	for _, id := range []photo.ID{third, "", "x", "statistics"} {
		if _, err := c.Info(t.Context(), id); !errors.Is(err, fs.ErrNotExist) {
			t.Errorf("%q: %v", id, err)
		}
	}
}

func TestInfoWithSomethingMissing(t *testing.T) {
	const whole = `{"originalFileName":"Zelbury","originalMimeType":"image/png","width":1,"height":2}`
	for body, ok := range map[string]bool{
		whole:                                  true,
		strings.Replace(whole, "1", "null", 1): true,
		strings.Replace(whole, "1", `"Zelbury"`, 1):            false,
		strings.Replace(whole, "width", "other", 1):            false,
		strings.Replace(whole, "height", "other", 1):           false,
		strings.Replace(whole, "originalFileName", "other", 1): false,
		strings.Replace(whole, "originalMimeType", "other", 1): false,
		strings.Replace(whole, `"image/png"`, "null", 1):       false,
		"null": false, "[]": false, "": false, `{"originalFileName":"Zelbury`: false,
	} {
		srv, c := serve(t, answers(body))
		got, err := c.Info(t.Context(), first)
		if (err == nil) != ok {
			t.Errorf("%s: %+v, %v", body, got, err)
		}
		tellsNothing(t, body, err, srv.URL)
	}
	for _, odd := range []string{`text/html`, `image/a b`, `image/a\r\nX: y`, `image/`, ``} {
		_, c := serve(t, answers(strings.Replace(whole, "image/png", odd, 1)))
		if got, err := c.Info(t.Context(), first); err != nil || got.Type != "application/octet-stream" {
			t.Errorf("%q: %+v, %v", odd, got, err)
		}
	}
}
