package immich_test

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/babarot/minifoto/backend/internal/config"
	"github.com/babarot/minifoto/backend/internal/immich"
	"github.com/babarot/minifoto/backend/internal/photo"
)

const (
	testKey = "a-key-nobody-may-see"
	// private stands for anything of a photo in an answer.
	private = "Zelbury"
)

func serve(t *testing.T, h http.HandlerFunc) (*httptest.Server, *immich.Client) {
	t.Helper()
	srv := httptest.NewServer(h)
	t.Cleanup(srv.Close)
	return srv, client(t, srv.URL, testKey)
}

func answers(body string) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, body)
	}
}

// calls are all the ways to ask for something.
func calls(ctx context.Context, c *immich.Client) map[string]error {
	errs := map[string]error{}
	_, errs["Now"] = c.Now(ctx)
	_, errs["Version"] = c.Version(ctx)
	_, errs["Months"] = c.Months(ctx)
	_, errs["Month"] = c.Month(ctx, "2031-04")
	_, errs["Changes"] = c.Changes(ctx, time.Date(2031, 1, 1, 0, 0, 0, 0, time.UTC))
	_, errs["Thumbnail"] = c.Thumbnail(ctx, first)
	_, errs["Preview"] = c.Preview(ctx, first)
	_, errs["Original"] = c.Original(ctx, first)
	_, errs["Video"] = c.Video(ctx, first, nil)
	_, errs["part of a Video"] = c.Video(ctx, first, &photo.Range{First: 5, Last: -1})
	_, errs["Info"] = c.Info(ctx, first)
	return errs
}

// tellsNothing checks an error, and every one inside it, in each way it
// could end up in a log.
func tellsNothing(t *testing.T, name string, err error, serverURL string) {
	t.Helper()
	u, perr := url.Parse(serverURL)
	if perr != nil {
		t.Fatal(perr)
	}
	for ; err != nil; err = errors.Unwrap(err) {
		for _, verb := range []string{"%v", "%+v", "%#v"} {
			s := fmt.Sprintf(verb, err)
			for _, secret := range []string{testKey, private, first, "2031", "/api", u.Hostname(), u.Port()} {
				if secret != "" && strings.Contains(s, secret) {
					t.Errorf("%s: %q is in %s", name, secret, s)
				}
			}
		}
	}
}

func TestErrorsTellNothing(t *testing.T) {
	long := strings.Repeat(" ", 1<<16)
	for name, h := range map[string]http.HandlerFunc{
		"401":         func(w http.ResponseWriter, _ *http.Request) { http.Error(w, private, http.StatusUnauthorized) },
		"403":         func(w http.ResponseWriter, _ *http.Request) { http.Error(w, private, http.StatusForbidden) },
		"500":         func(w http.ResponseWriter, _ *http.Request) { http.Error(w, private, http.StatusInternalServerError) },
		"no JSON":     answers(private),
		"other JSON":  answers(`["` + private + `"]`),
		"wrong types": answers(`{"id":"` + private + `","assets":"` + private + `","major":"` + private + `","timeBucket":1}`),
		"cut off": func(w http.ResponseWriter, _ *http.Request) {
			w.Header()["Date"] = nil
			w.Header().Set("Content-Length", "100000")
			_, _ = io.WriteString(w, `{"id":["`+private+long)
		},
		"dropped": func(http.ResponseWriter, *http.Request) { panic(http.ErrAbortHandler) },
	} {
		t.Run(name, func(t *testing.T) {
			srv, c := serve(t, func(w http.ResponseWriter, r *http.Request) {
				w.Header()["Date"] = nil
				h(w, r)
			})
			for call, err := range calls(t.Context(), c) {
				if err == nil {
					t.Errorf("%s: no error", call)
				}
				tellsNothing(t, call, err, srv.URL)
			}
		})
	}
	t.Run("nobody there", func(t *testing.T) {
		srv, c := serve(t, answers(`{}`))
		srv.Close()
		for call, err := range calls(t.Context(), c) {
			if err == nil {
				t.Errorf("%s: no error", call)
			}
			tellsNothing(t, call, err, srv.URL)
		}
	})
	t.Run("a name that is none", func(t *testing.T) {
		const nowhere = "http://immich.invalid:1"
		for call, err := range calls(t.Context(), client(t, nowhere, testKey)) {
			if err == nil {
				t.Errorf("%s: no error", call)
			}
			tellsNothing(t, call, err, nowhere)
		}
	})
}

func TestGivingUp(t *testing.T) {
	srv, c := serve(t, func(_ http.ResponseWriter, r *http.Request) { <-r.Context().Done() })
	over, cancel := context.WithCancel(t.Context())
	cancel()
	for call, err := range calls(over, c) {
		if !errors.Is(err, context.Canceled) {
			t.Errorf("%s: %v", call, err)
		}
		tellsNothing(t, call, err, srv.URL)
	}
	late, cancel := context.WithTimeout(t.Context(), 50*time.Millisecond)
	defer cancel()
	for call, err := range calls(late, c) {
		if !errors.Is(err, context.DeadlineExceeded) {
			t.Errorf("%s: %v", call, err)
		}
		tellsNothing(t, call, err, srv.URL)
	}
}

func TestTheClientTellsNothing(t *testing.T) {
	srv, c := serve(t, answers(`{}`))
	u, _ := url.Parse(srv.URL)
	for _, verb := range []string{"%v", "%+v", "%#v"} {
		if s := fmt.Sprintf(verb, c) + fmt.Sprintf(verb, *c); strings.Contains(s, testKey) || strings.Contains(s, u.Port()) {
			t.Errorf("%s shows where it goes: %s", verb, s)
		}
	}
	for _, bad := range []string{"", private, "ftp://" + private, "http://", "http://user:" + private + "@localhost", "http://[" + private} {
		if _, err := immich.New(bad, config.NewSecret(testKey)); err == nil || strings.Contains(err.Error(), private) {
			t.Errorf("%q: %v", bad, err)
		}
	}
	if _, err := immich.New(srv.URL, config.Secret{}); err == nil {
		t.Error("a client without a key")
	}
}

// good is a month of one photo, as Immich gives it.
const good = `{"id":["` + first + `"],"ratio":[1.5],"isFavorite":[false],"isImage":[true],"thumbhash":[null],` +
	`"createdAt":["2031-06-01T00:00:00"],"fileCreatedAt":["2031-04-09T00:00:00"],"localOffsetHours":[0],` +
	`"duration":[null],"city":[null],"latitude":[null],"longitude":[null]}`

// TestAMonthWithSomethingMissing would lose photos, or show them wrong, if
// what is missing were read as nothing.
func TestAMonthWithSomethingMissing(t *testing.T) {
	read := func(body string) error {
		_, c := serve(t, answers(body))
		photos, err := c.Month(t.Context(), "2031-04")
		if err != nil && photos != nil {
			t.Errorf("both photos and an error from %s", body)
		}
		return err
	}
	if err := read(good); err != nil {
		t.Fatal(err)
	}
	for _, column := range []string{
		"id", "ratio", "isFavorite", "isImage", "thumbhash", "createdAt", "fileCreatedAt", "localOffsetHours",
		"duration", "city", "latitude", "longitude",
	} {
		i := strings.Index(good, `"`+column+`":[`) + len(column) + 3
		j := i + strings.Index(good[i:], "]") + 1
		for name, instead := range map[string]string{"null": "null", "empty": "[]", "too long": good[i:j-1] + "," + good[i+1:j]} {
			if err := read(good[:i] + instead + good[j:]); err == nil {
				t.Errorf("%s: no error when it is %s", column, name)
			}
		}
		if err := read(strings.Replace(good, `"`+column+`"`, `"other"`, 1)); err == nil {
			t.Errorf("%s: no error without it", column)
		}
	}
	for name, body := range map[string]string{
		"nothing": `null`, "an empty object": `{}`, "an ID that is none": strings.Replace(good, first, "x", 1),
		"a date that is none": strings.Replace(good, "2031-04-09T00:00:00", "soon", 1),
	} {
		if err := read(body); err == nil {
			t.Errorf("%s: no error", name)
		}
	}
	for _, date := range []string{"10000-01-01T00:00:00", "0044-03-15T00:00:00 BC"} {
		if err := read(strings.Replace(good, "2031-04-09T00:00:00", date, 1)); err == nil || !strings.Contains(err.Error(), "a date out of range") {
			t.Errorf("%s: %v", date, err)
		}
	}
}

func TestMonthsWithSomethingMissing(t *testing.T) {
	for body, want := range map[string]string{
		`null`:                          "",
		`{}`:                            "",
		`[{}]`:                          "",
		`[{"timeBucket":"2031-04-01"}]`: "",
		`[{"timeBucket":"2031-04-02","count":1}]`:    "",
		`[{"timeBucket":"soon","count":1}]`:          "",
		`[{"timeBucket":"10000-01-01","count":1}]`:   "a date out of range",
		`[{"timeBucket":"0044-03-01 BC","count":1}]`: "a date out of range",
	} {
		_, c := serve(t, answers(body))
		if got, err := c.Months(t.Context()); err == nil || got != nil || !strings.Contains(err.Error(), want) {
			t.Errorf("%s: %v, %v", body, got, err)
		}
	}
}

func TestAMonthThatIsNone(t *testing.T) {
	_, c := serve(t, func(_ http.ResponseWriter, r *http.Request) { t.Errorf("it asked for %s", r.URL) })
	for _, m := range []string{"", "2031", "2031-13", "2031-4", "0000-01", "2031-04&x=y"} {
		if _, err := c.Month(t.Context(), photo.Month(m)); err == nil {
			t.Errorf("%q: no error", m)
		}
	}
}

func TestChangesWithSomethingMissing(t *testing.T) {
	const item = `{"id":"` + first + `","updatedAt":"2031-06-01T00:00:00.000Z","localDateTime":"2031-04-09T00:00:00.000Z"}`
	for body, ok := range map[string]bool{
		`{"assets":{"items":[` + item + `],"nextCursor":null}}`: true,
		`{"assets":{"items":[],"nextCursor":null}}`:             true,
		`{"assets":{"items":[` + item + `],"nextCursor":"a"}}`:  false, // the same page for ever
		`{"assets":{"items":[],"nextCursor":"a"}}`:              false,
		`{"assets":{"items":null,"nextCursor":null}}`:           false,
		`{"assets":{"items":[` + item + `]}}`:                   false, // an Immich that knows no cursor
		`{"assets":{}}`:                                         false,
		`{}`:                                                    false,
		`null`:                                                  false,
		`{"assets":{"items":[{"id":"` + first + `"}],"nextCursor":null}}`: false,
	} {
		_, c := serve(t, answers(body))
		if _, err := c.Changes(t.Context(), time.Now()); (err == nil) != ok {
			t.Errorf("%s: %v", body, err)
		}
	}
}

func TestPicturesThatAreNone(t *testing.T) {
	for name, h := range map[string]http.HandlerFunc{
		"a page":  func(w http.ResponseWriter, _ *http.Request) { w.Header().Set("Content-Type", "text/html") },
		"no type": func(w http.ResponseWriter, _ *http.Request) { w.Header()["Content-Type"] = nil },
		"a part": func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "image/jpeg")
			w.WriteHeader(http.StatusPartialContent)
		},
	} {
		_, c := serve(t, h)
		if _, err := c.Thumbnail(t.Context(), first); err == nil {
			t.Errorf("%s: no error", name)
		}
	}
}

// TestAPictureIsPassedOn reads the first part of a picture while Immich
// holds the rest back.
func TestAPictureIsPassedOn(t *testing.T) {
	read := make(chan struct{})
	srv, c := serve(t, func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "image/webp")
		w.Header().Set("Content-Length", "10")
		_, _ = io.WriteString(w, "first")
		_ = http.NewResponseController(w).Flush()
		<-read
		panic(http.ErrAbortHandler)
	})
	img, err := c.Thumbnail(t.Context(), first)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = img.Body.Close() }()
	b := make([]byte, 5)
	if _, err := io.ReadFull(img.Body, b); err != nil || string(b) != "first" || img.Size != 10 || img.Type != "image/webp" {
		t.Errorf("%q, %+v, %v", b, img, err)
	}
	close(read)
	_, err = io.ReadAll(img.Body)
	if err == nil {
		t.Error("half a picture is taken for a whole one")
	}
	tellsNothing(t, "the rest", err, srv.URL)
}

// TestRedirectsAreNotFollowed keeps the key from a server that Immich, or
// whatever is in its place, points to: Go would send it there as well.
func TestRedirectsAreNotFollowed(t *testing.T) {
	other := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		t.Errorf("another server got %s, with the key %q", r.URL, r.Header.Get("x-api-key"))
	}))
	defer other.Close()
	_, c := serve(t, func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, other.URL, http.StatusTemporaryRedirect)
	})
	for call, err := range calls(t.Context(), c) {
		if call != "Now" && err == nil {
			t.Errorf("%s: no error", call)
		}
		tellsNothing(t, call, err, other.URL)
	}
}

const asChild = "MINIFOTO_TEST_PROXY_CHILD"

// TestNoProxy runs this test again in a process that was told of a proxy: Go
// reads the environment once, and never uses a proxy for this machine. The
// proxy must hear from the client that takes it, and not from ours.
func TestNoProxy(t *testing.T) {
	if os.Getenv(asChild) != "" {
		if r, err := http.Get("http://control.invalid/"); err == nil {
			_ = r.Body.Close()
		}
		calls(t.Context(), client(t, "http://immich.invalid", testKey))
		return
	}
	var mu sync.Mutex
	var heard []string
	proxy := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		heard = append(heard, r.Host)
	}))
	defer proxy.Close()
	cmd := exec.CommandContext(t.Context(), os.Args[0], "-test.run=^TestNoProxy$")
	cmd.Env = append(os.Environ(), asChild+"=1", "HTTP_PROXY="+proxy.URL, "http_proxy="+proxy.URL, "NO_PROXY=", "no_proxy=")
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("%v: %s", err, out)
	}
	mu.Lock()
	defer mu.Unlock()
	if len(heard) != 1 || heard[0] != "control.invalid" {
		t.Errorf("the proxy heard of %q, want control.invalid alone", heard)
	}
}
