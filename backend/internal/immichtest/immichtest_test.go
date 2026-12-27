package immichtest_test

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"image/jpeg"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/babarot/minifoto/backend/internal/immichtest"
)

const (
	first  = "00000001-0000-4000-8000-000000000001"
	second = "00000002-0000-4000-8000-000000000002"
	third  = "00000003-0000-4000-8000-000000000003"
)

const (
	bucketsPath = "/api/timeline/buckets?visibility=timeline"
	marchPath   = "/api/timeline/bucket?visibility=timeline&withCoordinates=true&timeBucket=2031-03-01T00:00:00.000Z"
	aprilPath   = "/api/timeline/bucket?visibility=timeline&withCoordinates=true&timeBucket=2031-04-01T00:00:00.000Z"
)

func start(t *testing.T, o immichtest.Options) *immichtest.Immich {
	t.Helper()
	f := immichtest.Start(o)
	t.Cleanup(f.Close)
	return f
}

// ask gives the status and the body as they come, since the point is what
// the answers look like and not what a client makes of them.
func ask(t *testing.T, f *immichtest.Immich, method, path, body string) (int, string) {
	t.Helper()
	req, err := http.NewRequestWithContext(t.Context(), method, f.URL()+path, strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("x-api-key", immichtest.Key)
	r, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = r.Body.Close() }()
	b, err := io.ReadAll(r.Body)
	if err != nil {
		t.Fatal(err)
	}
	return r.StatusCode, strings.TrimSpace(string(b))
}

func want(t *testing.T, f *immichtest.Immich, path, body string) {
	t.Helper()
	if code, got := ask(t, f, http.MethodGet, path, ""); code != http.StatusOK || got != body {
		t.Errorf("%s: %d\n got %s\nwant %s", path, code, got, body)
	}
}

// photos are one in the evening of March and one in the first hour of April,
// which in UTC are on the same day.
func photos() []immichtest.Photo {
	added := time.Date(2031, 5, 1, 2, 3, 4, 567891e3, time.UTC)
	return []immichtest.Photo{
		{
			ID: first, FileName: "a.jpg", Taken: time.Date(2031, 3, 31, 13, 0, 0, 0, time.UTC), Offset: 9 * time.Hour,
			Added: added, Updated: added, Width: 4000, Height: 3000, NoThumbnail: true,
		},
		{
			ID: second, FileName: "b.mp4", Taken: time.Date(2031, 3, 31, 15, 30, 0, 120e6, time.UTC), Offset: 9*time.Hour + 30*time.Minute,
			Added: added, Updated: added.Add(time.Minute), Width: 1080, Height: 1920, NoThumbnail: true,
			Video: true, Length: 1500 * time.Millisecond, Favorite: true, City: "Ostmere", Located: true, Lat: -48.5, Lon: 0,
		},
	}
}

func TestMonthsAreThoseOfTheWallClock(t *testing.T) {
	f := start(t, immichtest.Options{Photos: photos()})
	want(t, f, bucketsPath, `[{"timeBucket":"2031-04-01","count":1},{"timeBucket":"2031-03-01","count":1}]`)
	want(t, f, aprilPath, `{"id":["`+second+`"],"ownerId":["`+immichtest.Owner+`"],"ratio":[0.563],"isFavorite":[true],`+
		`"visibility":["timeline"],"isTrashed":[false],"isImage":[false],"thumbhash":[null],`+
		`"createdAt":["2031-05-01T02:03:04.567891"],"fileCreatedAt":["2031-03-31T15:30:00.12"],"localOffsetHours":[9.5],`+
		`"duration":[1500],"projectionType":[null],"livePhotoVideoId":[null],"city":["Ostmere"],"country":["Nowhere"],`+
		`"latitude":[-48.5],"longitude":[0]}`)
	want(t, f, marchPath, `{"id":["`+first+`"],"ownerId":["`+immichtest.Owner+`"],"ratio":[1.333],"isFavorite":[false],`+
		`"visibility":["timeline"],"isTrashed":[false],"isImage":[true],"thumbhash":[null],`+
		`"createdAt":["2031-05-01T02:03:04.567891"],"fileCreatedAt":["2031-03-31T13:00:00"],"localOffsetHours":[9],`+
		`"duration":[null],"projectionType":[null],"livePhotoVideoId":[null],"city":[null],"country":[null],`+
		`"latitude":[null],"longitude":[null]}`)
}

func TestNoPhotos(t *testing.T) {
	f := start(t, immichtest.Options{})
	want(t, f, bucketsPath, `[]`)
	code, body := ask(t, f, http.MethodGet, aprilPath, "")
	if code != http.StatusOK || !strings.HasPrefix(body, `{"id":[],"ownerId":[],`) || strings.Contains(body, "null") {
		t.Errorf("%d %s", code, body)
	}
}

func TestOrderInAMonth(t *testing.T) {
	// The third was taken after the second, but on the day before by the
	// clock on the wall. The day counts first
	at := time.Date(2031, 3, 10, 12, 0, 0, 0, time.UTC)
	f := start(t, immichtest.Options{Photos: []immichtest.Photo{
		{ID: first, FileName: "a.jpg", Taken: at, Offset: 13 * time.Hour},
		{ID: second, FileName: "b.jpg", Taken: at, Offset: 13 * time.Hour},
		{ID: third, FileName: "c.jpg", Taken: at.Add(time.Hour), Offset: -5 * time.Hour},
	}})
	_, body := ask(t, f, http.MethodGet, marchPath, "")
	if ids := `{"id":["` + second + `","` + first + `","` + third + `"]`; !strings.HasPrefix(body, ids) {
		t.Errorf("got %s, want %s first", body, ids)
	}
}

type found struct {
	Assets struct {
		Count int
		Items []struct {
			ID, UpdatedAt, LocalDateTime, FileCreatedAt, Visibility string
			IsTrashed                                               bool
		}
		NextCursor *string
	}
}

func search(t *testing.T, f *immichtest.Immich, body string) found {
	t.Helper()
	code, got := ask(t, f, http.MethodPost, "/api/search/metadata", body)
	if code != http.StatusOK {
		t.Fatalf("%s: %d %s", body, code, got)
	}
	var r found
	if err := json.Unmarshal([]byte(got), &r); err != nil {
		t.Fatal(err)
	}
	return r
}

func TestSearch(t *testing.T) {
	f := start(t, immichtest.Options{Photos: photos()})
	r := search(t, f, `{"filter":{"updatedAt":{"gte":"2031-01-01T00:00:00.000Z"}}}`)
	if len(r.Assets.Items) != 2 || r.Assets.Count != 2 || r.Assets.NextCursor != nil {
		t.Fatalf("got %+v", r)
	}
	a := r.Assets.Items[0]
	if a.ID != second || a.UpdatedAt != "2031-05-01T02:04:04.567Z" || a.FileCreatedAt != "2031-03-31T15:30:00.120Z" ||
		a.LocalDateTime != "2031-04-01T01:00:00.120Z" || a.IsTrashed || a.Visibility != "timeline" {
		t.Errorf("got %+v", a)
	}
	if r := search(t, f, `{"filter":{"updatedAt":{"gte":"2031-05-01T02:04:04.567Z"}}}`); len(r.Assets.Items) != 1 {
		t.Errorf("from the last change on: got %+v", r)
	}
}

func TestSearchGoesOnFromTheCursor(t *testing.T) {
	var many []immichtest.Photo
	at := time.Date(2031, 3, 10, 12, 0, 0, 0, time.UTC)
	for i := range 2500 {
		// Several at the same moment, so that the ID has to decide
		many = append(many, immichtest.Photo{
			ID: fmt.Sprintf("%08x-0000-4000-8000-000000000000", i), Taken: at.Add(time.Duration(i/7) * time.Second), Updated: at,
		})
	}
	f := start(t, immichtest.Options{Photos: many})
	seen, cursor, pages := map[string]bool{}, "", 0
	for {
		r := search(t, f, `{"filter":{"updatedAt":{"gte":"2031-01-01T00:00:00Z"}},"size":1000`+cursor+`}`)
		pages++
		for _, a := range r.Assets.Items {
			seen[a.ID] = true
		}
		if r.Assets.NextCursor == nil {
			break
		}
		cursor = `,"cursor":"` + *r.Assets.NextCursor + `"`
	}
	if pages != 3 || len(seen) != len(many) {
		t.Errorf("%d photos in %d pages", len(seen), pages)
	}
}

func TestRefuses(t *testing.T) {
	const filter = `"filter":{"updatedAt":{"gte":"2031-01-01T00:00:00Z"}}`
	f := start(t, immichtest.Options{Photos: photos()})
	for _, tt := range []struct {
		name, method, path, body string
		code                     int
	}{
		{"the filter with an old field", "POST", "/api/search/metadata", `{` + filter + `,"updatedAfter":"2031-01-01T00:00:00Z"}`, 400},
		{"the cursor with a page", "POST", "/api/search/metadata", `{` + filter + `,"page":2}`, 400},
		{"more than 1,000", "POST", "/api/search/metadata", `{` + filter + `,"size":1001}`, 400},
		{"a broken cursor", "POST", "/api/search/metadata", `{` + filter + `,"cursor":"x"}`, 400},
		{"a date that is none", "POST", "/api/search/metadata", `{"filter":{"updatedAt":{"gte":"soon"}}}`, 400},
		{"what it does not filter by", "POST", "/api/search/metadata", `{"filter":{"city":{"eq":"Ostmere"}}}`, 501},
		{"an order it does not know", "POST", "/api/search/metadata", `{` + filter + `,"orderBy":{}}`, 501},
		{"a search in the old way", "POST", "/api/search/metadata", `{"updatedAfter":"2031-01-01T00:00:00Z"}`, 501},
		{"every visibility", "GET", "/api/timeline/buckets", "", 501},
		{"an argument it does not know", "GET", bucketsPath + "&order=asc", "", 501},
		{"a photo that is not there", "GET", "/api/assets/" + third + "/thumbnail", "", 400},
		{"a photo without an ID", "GET", "/api/assets/x/thumbnail", "", 400},
		{"a picture before it is made", "GET", "/api/assets/" + first + "/thumbnail", "", 404},
		{"the largest picture", "GET", "/api/assets/" + first + "/thumbnail?size=fullsize", "", 501},
		{"a change", "DELETE", "/api/assets", `{"ids":[]}`, 501},
		{"another path", "GET", "/api/albums", "", 501},
	} {
		if code, body := ask(t, f, tt.method, tt.path, tt.body); code != tt.code {
			t.Errorf("%s: %d %s, want %d", tt.name, code, body, tt.code)
		}
	}
}

func TestKey(t *testing.T) {
	f := start(t, immichtest.Options{})
	for path, code := range map[string]int{bucketsPath: 401, "/api/albums": 401, "/api/server/version": 200} {
		r, err := http.Get(f.URL() + path)
		if err != nil {
			t.Fatal(err)
		}
		_ = r.Body.Close()
		if r.StatusCode != code {
			t.Errorf("%s without the key: %d, want %d", path, r.StatusCode, code)
		}
	}
}

func TestVersionAndClock(t *testing.T) {
	now := time.Date(2031, 5, 1, 12, 0, 0, 0, time.UTC)
	f := start(t, immichtest.Options{Now: func() time.Time { return now }})
	r, err := http.Get(f.URL() + "/api/server/version")
	if err != nil {
		t.Fatal(err)
	}
	b, _ := io.ReadAll(r.Body)
	_ = r.Body.Close()
	if got := strings.TrimSpace(string(b)); got != `{"major":4,"minor":0,"patch":1,"prerelease":null,"featureLevel":1}` {
		t.Errorf("got %s", got)
	}
	if got := r.Header.Get("Date"); got != "Thu, 01 May 2031 12:00:00 GMT" {
		t.Errorf("the clock says %s", got)
	}
}

func TestAPhotoComesInSteps(t *testing.T) {
	now := time.Date(2031, 5, 2, 0, 0, 0, 0, time.UTC)
	f := start(t, immichtest.Options{Now: func() time.Time { now = now.Add(time.Second); return now }})
	// The file is from April, and says it was taken in March once it is read
	f.Add(immichtest.Photo{ID: first, Taken: time.Date(2031, 4, 9, 0, 0, 0, 0, time.UTC), Unread: true, NoThumbnail: true})
	want(t, f, bucketsPath, `[{"timeBucket":"2031-04-01","count":1}]`)
	if _, body := ask(t, f, http.MethodGet, aprilPath, ""); !strings.HasPrefix(body, `{"id":[],`) {
		t.Errorf("a photo that was not read is in its month: %s", body)
	}
	before := search(t, f, `{"filter":{"updatedAt":{"gte":"2031-01-01T00:00:00Z"}}}`).Assets.Items[0].UpdatedAt

	f.Change(first, func(p *immichtest.Photo) { p.Unread, p.Taken = false, time.Date(2031, 3, 9, 0, 0, 0, 0, time.UTC) })
	want(t, f, bucketsPath, `[{"timeBucket":"2031-03-01","count":1}]`)
	if _, body := ask(t, f, http.MethodGet, marchPath, ""); !strings.HasPrefix(body, `{"id":["`+first) {
		t.Errorf("the photo is not in its new month: %s", body)
	}
	if after := search(t, f, `{"filter":{"updatedAt":{"gte":"2031-01-01T00:00:00Z"}}}`).Assets.Items[0].UpdatedAt; after <= before {
		t.Errorf("changed at %s, and before that at %s", after, before)
	}
}

func TestTrashAndArchive(t *testing.T) {
	f := start(t, immichtest.Options{Photos: photos()})
	f.Trash(first)
	f.Change(second, func(p *immichtest.Photo) { p.Archived = true })
	want(t, f, bucketsPath, `[]`)
	r := search(t, f, `{"filter":{"updatedAt":{"gte":"2001-01-01T00:00:00Z"}}}`)
	if len(r.Assets.Items) != 2 || r.Assets.Items[0].Visibility != "archive" || !r.Assets.Items[1].IsTrashed {
		t.Errorf("got %+v", r)
	}
}

func TestStop(t *testing.T) {
	f := start(t, immichtest.Options{})
	f.Stop()
	if r, err := http.Get(f.URL() + "/api/server/version"); err == nil {
		_ = r.Body.Close()
		t.Errorf("it answers %d", r.StatusCode)
	}
	f.Resume()
	want(t, f, bucketsPath, `[]`)
}

func TestPictures(t *testing.T) {
	f := start(t, immichtest.Options{Photos: []immichtest.Photo{
		{ID: first, Width: 3000, Height: 2000},
		{ID: second, Width: 3000, Height: 2000, Edited: true},
	}})
	for _, tt := range []struct {
		id, query     string
		width, height int
	}{
		{first, "", 375, 250},
		{first, "?size=thumbnail&edited=true", 375, 250},
		{first, "?size=preview", 1440, 960},
		// Turned by an edit: who does not ask for the edited one gets the
		// picture from before
		{second, "?edited=true", 375, 250},
		{second, "", 250, 375},
	} {
		code, body := ask(t, f, http.MethodGet, "/api/assets/"+tt.id+"/thumbnail"+tt.query, "")
		if code != http.StatusOK {
			t.Fatalf("%q: %d", tt.query, code)
		}
		c, err := jpeg.DecodeConfig(bytes.NewReader([]byte(body)))
		if err != nil {
			t.Fatal(err)
		}
		if c.Width != tt.width || c.Height != tt.height {
			t.Errorf("%s%s: %dx%d, want %dx%d", tt.id, tt.query, c.Width, c.Height, tt.width, tt.height)
		}
	}
}

func TestSets(t *testing.T) {
	for set, count := range map[immichtest.Set]int{
		immichtest.Empty: 0, immichtest.Ordinary: 420, immichtest.Plain: 420, immichtest.Large: 200_000,
	} {
		t.Run(string(set), func(t *testing.T) {
			if named, ok := immichtest.Named(string(set)); !ok || named != set {
				t.Errorf("Named gives %q, %v", named, ok)
			}
			ps, again := immichtest.Photos(set), immichtest.Photos(set)
			if len(ps) != count {
				t.Fatalf("%d photos, want %d", len(ps), count)
			}
			ids := map[string]bool{}
			var cities, videos, loved, otherMonth int
			for i, p := range ps {
				if p != again[i] {
					t.Fatalf("photo %d is not the same the second time", i)
				}
				ids[p.ID] = true
				if p.City != "" || p.Located {
					cities++
				}
				if p.Video {
					videos++
				}
				if p.Favorite {
					loved++
				}
				if p.Taken.Month() != p.Taken.Add(p.Offset).Month() {
					otherMonth++
				}
			}
			if len(ids) != count {
				t.Errorf("%d IDs for %d photos", len(ids), count)
			}
			if count == 0 {
				return
			}
			if (cities == 0) != (set == immichtest.Plain) {
				t.Errorf("%d photos with a place", cities)
			}
			if videos == 0 || loved == 0 || otherMonth == 0 {
				t.Errorf("%d videos, %d loved, %d in another month than in UTC: want some of each", videos, loved, otherMonth)
			}
		})
	}
}

func TestThumbhashIsWhole(t *testing.T) {
	f := start(t, immichtest.Options{Photos: []immichtest.Photo{{
		ID: first, Taken: time.Date(2031, 3, 9, 0, 0, 0, 0, time.UTC), Width: 3000, Height: 2000,
	}}})
	_, body := ask(t, f, http.MethodGet, marchPath, "")
	var month struct{ Thumbhash []string }
	if err := json.Unmarshal([]byte(body), &month); err != nil {
		t.Fatal(err)
	}
	b, err := base64.StdEncoding.DecodeString(month.Thumbhash[0])
	// 5 bytes of header, then half a byte for each part: of a picture of 3
	// to 2, 22 parts for the brightness and 5 for each of the colors
	if err != nil || len(b) != 5+16 {
		t.Errorf("%d bytes, %v", len(b), err)
	}
}
