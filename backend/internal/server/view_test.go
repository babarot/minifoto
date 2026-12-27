package server

import (
	"cmp"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/babarot/minifoto/backend/internal/immichtest"
	"github.com/babarot/minifoto/backend/internal/library"
	"github.com/babarot/minifoto/backend/internal/photo"
)

// listed are two photos of a month with nothing in common.
func listed() []photo.Photo {
	return []photo.Photo{
		{
			ID: "one", Local: time.Date(2031, 4, 30, 23, 59, 58, 7e6, time.UTC), Added: time.Date(2031, 5, 2, 0, 0, 0, 0, time.UTC),
			Ratio: 1.5, Thumbhash: thumbhash, Loved: true, City: "Ostmere/Quorrin", Located: true, Lat: -48.5, Lon: -123.5,
		},
		{
			ID: "two", Local: time.Date(2031, 4, 2, 1, 2, 3, 0, time.UTC), Added: time.Date(2031, 4, 3, 0, 0, 0, 0, time.UTC),
			Ratio: 1, Video: true, Length: 12345 * time.Millisecond,
		},
	}
}

// fill puts months in the place of what a library has of them.
func fill(t *testing.T, l *library.Library, months map[photo.Month][]photo.Photo) {
	t.Helper()
	var loads []library.Load
	for m, photos := range months {
		loads = append(loads, library.Load{Month: m, Since: l.Mark(m), Photos: photos})
	}
	if stale := l.Replace(loads); len(stale) > 0 {
		t.Fatalf("Replace refused %d months", len(stale))
	}
}

// viewing gives a server with listed in it, and its log.
func viewing(t *testing.T) (*Server, *library.Library, *logged) {
	t.Helper()
	o, log := options(built()), &logged{}
	o.Library, o.ThumbnailVersion = library.New(MonthShape), 7
	o.Log = slog.New(slog.NewTextHandler(log, &slog.HandlerOptions{Level: slog.LevelDebug}))
	fill(t, o.Library, map[photo.Month][]photo.Photo{"2031-04": listed()})
	s, err := New(o)
	if err != nil {
		t.Fatal(err)
	}
	return s, o.Library, log
}

// parse reads an answer that has to be a success.
func parse[T any](t *testing.T, r *http.Response) T {
	t.Helper()
	var v T
	if err := json.Unmarshal([]byte(content(t, r)), &v); err != nil || r.StatusCode != http.StatusOK {
		t.Fatalf("%d, %v", r.StatusCode, err)
	}
	return v
}

func skeletonOf(t *testing.T, s http.Handler, key string) Skeleton {
	t.Helper()
	return parse[Skeleton](t, request(t, s, "GET", "api/view/"+url.PathEscape(key)))
}

// TestFormOfTheAnswers: browsers keep a month for a year, by a version that
// has MonthShape in it. When the form of a month changes here, MonthShape has
// to change with it.
func TestFormOfTheAnswers(t *testing.T) {
	s, l, _ := viewing(t)
	version := l.Skeleton(view(t, "library"))[0].Version
	for path, want := range map[string]string{
		"api/view/library": `{"ready":true,"pictures":"7","months":[` +
			`{"month":"2031-04","version":"` + version + `","days":[[30,1],[2,1]],"ratios":"pYA="}]}`,
		"api/view/recent": `{"ready":true,"pictures":"7","months":[` +
			`{"month":"2031-05","version":"` + l.Skeleton(view(t, "recent"))[0].Version + `","days":[],"ratios":"pQ=="},` +
			`{"month":"2031-04","version":"` + l.Skeleton(view(t, "recent"))[1].Version + `","days":[],"ratios":"gA=="}]}`,
		"api/view/place:Nowhere": `{"ready":true,"pictures":"7","months":[]}`,
	} {
		if got := content(t, request(t, s, "GET", path)); got != want+"\n" {
			t.Errorf("%s:\ngot  %swant %s", path, got, want)
		}
	}
	got := "shape " + MonthShape + ": " + content(t, request(t, s, "GET", "api/view/library/2031-04?v="+version))
	want := `shape 1: {"ids":["one","two"],"taken":[1935359998007,1932858123000],"ratios":[1.5,1],` +
		`"thumbhashes":["` + thumbhash + `",""],"loved":[true,false],"videos":[false,true],"lengths":[0,12345],` +
		`"cities":["Ostmere/Quorrin",""]}` + "\n"
	if got != want {
		t.Errorf("got  %swant %s", got, want)
	}
}

func view(t *testing.T, key string) library.View {
	t.Helper()
	v, ok := library.ParseView(key)
	if !ok {
		t.Fatalf("no view %q", key)
	}
	return v
}

func TestViewAnswers(t *testing.T) {
	s, l, log := viewing(t)
	version := l.Skeleton(view(t, "library"))[0].Version
	loved := l.Skeleton(view(t, "loved"))[0].Version
	const old, noView, noAPI = `{"code":"old_version"}`, `{"code":"no_such_view"}`, `{"code":"no_such_api"}`
	for _, tt := range []struct {
		name, method, path string
		code               int
		cache, body        string // The body only of a failure
	}{
		{"a skeleton", "GET", "view/library", 200, "no-store", ""},
		{"a skeleton of nothing", "GET", "view/place:Nowhere", 200, "no-store", ""},
		{"an area", "GET", "view/area:-124,-49,-123,-48", 200, "no-store", ""},
		{"a month", "GET", "view/library/2031-04?v=" + version, 200, forever, ""},
		{"a month of another view", "GET", "view/loved/2031-04?v=" + loved, 200, forever, ""},
		{"a version of another view", "GET", "view/loved/2031-04?v=" + version, 409, "no-store", old},
		{"an old version", "GET", "view/library/2031-04?v=" + strings.Repeat("0", 32), 409, "no-store", old},
		{"no version", "GET", "view/library/2031-04", 409, "no-store", old},
		{"an empty version", "GET", "view/library/2031-04?v=", 409, "no-store", old},
		{"a month that is not there", "GET", "view/library/2031-05?v=" + version, 409, "no-store", old},
		{"a month that is none", "GET", "view/library/april?v=" + version, 409, "no-store", old},
		{"no such view", "GET", "view/person:1", 404, "no-store", noView},
		{"an area that is none", "GET", "view/area:1,2,3", 404, "no-store", noView},
		{"a month of no such view", "GET", "view/nothing/2031-04?v=" + version, 404, "no-store", noView},
		{"no view at all", "GET", "view", 404, "no-store", noAPI},
		{"a view without a name", "GET", "view/", 404, "no-store", noAPI},
		{"more than a month", "GET", "view/library/2031-04/1?v=" + version, 404, "no-store", noAPI},
		{"a post", "POST", "view/library", 403, "no-store", `{"code":"not_from_ui"}`},
	} {
		for _, method := range []string{tt.method, "HEAD"} {
			if tt.method == "POST" && method == "HEAD" {
				continue
			}
			t.Run(method+" "+tt.name, func(t *testing.T) {
				r := request(t, s, method, "api/"+tt.path)
				if got := r.Header.Get("Cache-Control"); r.StatusCode != tt.code || got != tt.cache {
					t.Errorf("%d with %q, want %d with %q", r.StatusCode, got, tt.code, tt.cache)
				}
				if got := content(t, r); tt.body != "" && got != tt.body+"\n" {
					t.Errorf("got %q, want %q", got, tt.body)
				}
				if r.Header.Get(BuildHeader) == "" || r.Header.Get("Content-Security-Policy") != apiCSP {
					t.Errorf("headers %v", r.Header)
				}
			})
		}
	}
	if got := request(t, s, "POST", "api/view/library", ChangeHeader, "1"); got.StatusCode != 404 {
		t.Errorf("a post from the UI: %d", got.StatusCode)
	}
	if got := log.String(); got != "" {
		t.Errorf("logged %q", got)
	}
}

// TestAnOldVersionGetsNothingNew: what a browser is given for a version, it
// shows for a year.
func TestAnOldVersionGetsNothingNew(t *testing.T) {
	s, l, _ := viewing(t)
	at := func(version string) string { return "api/view/library/2031-04?v=" + version }
	before := skeletonOf(t, s, "library").Months[0].Version
	first := content(t, request(t, s, "GET", at(before)))

	changed := listed()
	changed[0].Loved = false
	fill(t, l, map[photo.Month][]photo.Photo{"2031-04": changed})
	after := skeletonOf(t, s, "library").Months[0].Version
	if r := request(t, s, "GET", at(before)); r.StatusCode != 409 || r.Header.Get("Cache-Control") != "no-store" {
		t.Errorf("the old version: %d with %v", r.StatusCode, r.Header)
	}
	if m := parse[Month](t, request(t, s, "GET", at(after))); m.Loved[0] {
		t.Error("the new version has the old content")
	}

	fill(t, l, map[photo.Month][]photo.Photo{"2031-04": listed()})
	if again := content(t, request(t, s, "GET", at(before))); again != first {
		t.Errorf("changed back, the version has %s, and had %s", again, first)
	}
}

func TestNotReadIsNotEmpty(t *testing.T) {
	o := options(built())
	ready := false
	o.Ready = func() bool { return ready }
	s, err := New(o)
	if err != nil {
		t.Fatal(err)
	}
	const unread = `{"ready":false,"pictures":"0","months":[]}` + "\n"
	if got := content(t, request(t, s, "GET", "api/view/library")); got != unread {
		t.Errorf("before the list is read: %s", got)
	}
	ready = true
	if got := skeletonOf(t, s, "library"); !got.Ready || len(got.Months) != 0 {
		t.Errorf("a list without photos: %+v", got)
	}

	// The list comes in while it is asked whether it was read. After a no,
	// the library is not looked at, and after a yes, not before that
	for said, months := range map[bool]int{false: 0, true: 1} {
		o.Library = library.New(MonthShape)
		o.Ready = func() bool {
			fill(t, o.Library, map[photo.Month][]photo.Photo{"2031-04": listed()})
			return said
		}
		if s, err = New(o); err != nil {
			t.Fatal(err)
		}
		if got := skeletonOf(t, s, "library"); got.Ready != said || len(got.Months) != months {
			t.Errorf("ready: %v, with %d months, want %v with %d", got.Ready, len(got.Months), said, months)
		}
	}
}

func TestNamesOfPlaces(t *testing.T) {
	for _, city := range []string{"Ostmere/Quorrin", "/", "a//b", "../status", "100%", "%2F", "Is it?", "a#b", "a b+c", "Ærødal", `"q"`} {
		o := options(built())
		photos := listed()
		photos[0].City = city
		fill(t, o.Library, map[photo.Month][]photo.Photo{"2031-04": photos})
		s, err := New(o)
		if err != nil {
			t.Fatal(err)
		}
		key := "place:" + city
		months := skeletonOf(t, s, key).Months
		if len(months) != 1 {
			t.Errorf("%q: %d months", city, len(months))
			continue
		}
		m := parse[Month](t, request(t, s, "GET", "api/view/"+url.PathEscape(key)+"/2031-04?v="+months[0].Version))
		if !slices.Equal(m.Cities, []string{city}) {
			t.Errorf("%q: got %q", city, m.Cities)
		}
	}
}

// TestNoWayAround: the mux sends a path it finds untidy on to a tidy one,
// without the token.
func TestNoWayAround(t *testing.T) {
	s, _, _ := viewing(t)
	for _, path := range []string{
		"/" + token + "/api//status", "/" + token + "/api/x/../status", "/" + token + "/api/%2e%2e/status", "/" + token + "/api/status/",
		"/" + token + "/api%2F%2Fstatus", "/" + token + "%2Fapi%2F/status", "/" + token + "/ap%69//status", "/" + token + "/api/%2Fstatus",
		"/" + token + `/api/"//status`, "/" + token + "/api/", "/" + token + "/api/photo/..%2F..%2Fstatus/thumb",
	} {
		u, err := url.Parse(path)
		if err != nil {
			t.Fatal(err)
		}
		asked := httptest.NewRequest("GET", "/", nil)
		asked.URL = u
		got := httptest.NewRecorder()
		s.ServeHTTP(got, asked)
		if got.Code >= 300 && got.Code < 400 || strings.Contains(got.Body.String(), `"build"`) {
			t.Errorf("%s: %d to %q", path, got.Code, got.Header().Get("Location"))
		}
	}
}

func TestALargeSkeletonIsSmall(t *testing.T) {
	months, count := map[photo.Month][]photo.Photo{}, 0
	for _, p := range immichtest.Photos(immichtest.Large) {
		local := p.Taken.Add(p.Offset).UTC()
		m := photo.Month(local.Format("2006-01"))
		months[m] = append(months[m], photo.Photo{ID: photo.ID(p.ID), Local: local, Ratio: float64(p.Width) / float64(p.Height)})
		count++
	}
	for _, photos := range months {
		slices.SortFunc(photos, func(a, b photo.Photo) int { return cmp.Or(b.Local.Compare(a.Local), cmp.Compare(a.ID, b.ID)) })
	}
	o := options(built())
	fill(t, o.Library, months)
	s, err := New(o)
	if err != nil {
		t.Fatal(err)
	}
	r := request(t, s, "GET", "api/view/library", "Accept-Encoding", "gzip")
	if r.ContentLength > 125_000 || r.Header.Get("Content-Encoding") != "gzip" {
		t.Errorf("%d bytes in %q, want at most 125000 in gzip", r.ContentLength, r.Header.Get("Content-Encoding"))
	}
	t.Logf("%d photos in %d months: %d bytes", count, len(months), r.ContentLength)
	got := 0
	for _, m := range parse[Skeleton](t, r).Months {
		got += len(m.Ratios)
	}
	if got != count || count != 200_000 {
		t.Errorf("%d photos of %d", got, count)
	}
}
