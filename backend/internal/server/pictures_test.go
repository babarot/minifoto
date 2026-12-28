package server

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/babarot/minifoto/backend/internal/photo"
)

const (
	photoID   = "00000001-0000-4000-8000-000000000001"
	thumbhash = "+/eHBQAAd3d3d3d3dw=="
)

// kept is the v of a picture that a browser may keep, from a server with the
// thumbnail version 7.
var kept = "7-" + thumbhash

// pictures stands for Immich. size is thumb or preview.
type pictures func(ctx context.Context, size string, id photo.ID) (photo.Image, error)

func (p pictures) Thumbnail(ctx context.Context, id photo.ID) (photo.Image, error) {
	return p(ctx, "thumb", id)
}

func (p pictures) Preview(ctx context.Context, id photo.ID) (photo.Image, error) {
	return p(ctx, "preview", id)
}

func (p pictures) Original(ctx context.Context, id photo.ID) (photo.Image, error) {
	return p(ctx, "original", id)
}

func (p pictures) Video(context.Context, photo.ID, *photo.Range) (photo.Video, error) {
	return photo.Video{}, fs.ErrNotExist
}

func (p pictures) Info(context.Context, photo.ID) (photo.Info, error) {
	return photo.Info{}, fs.ErrNotExist
}

// received is the body of a picture. It tells when it is closed.
type received struct {
	io.Reader
	closed chan struct{}
	once   sync.Once
}

func receive(r io.Reader) *received { return &received{Reader: r, closed: make(chan struct{})} }

func (b *received) Close() error {
	b.once.Do(func() { close(b.closed) })
	return nil
}

// reader reads by calling itself.
type reader func([]byte) (int, error)

func (r reader) Read(p []byte) (int, error) { return r(p) }

// logged is a log that is written to and read at once.
type logged struct {
	mu sync.Mutex
	b  strings.Builder
}

func (l *logged) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.Write(p)
}

func (l *logged) String() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.String()
}

// serve starts a server that has the pictures p, and gives the URL of the
// photo. A recorder would not do: it has no connection to cut.
func serve(t *testing.T, p pictures) (srv *httptest.Server, at string, log *logged) {
	t.Helper()
	log = &logged{}
	o := options(built())
	o.Pictures, o.ThumbnailVersion, o.Log = p, 7, slog.New(slog.NewTextHandler(log, nil))
	s, err := New(o)
	if err != nil {
		t.Fatal(err)
	}
	srv = httptest.NewServer(s)
	t.Cleanup(srv.Close)
	return srv, srv.URL + "/" + token + "/api/photo/" + photoID, log
}

func ask(t *testing.T, ctx context.Context, method, at string) (*http.Response, error) {
	t.Helper()
	r, err := http.NewRequestWithContext(ctx, method, at, nil)
	if err != nil {
		t.Fatal(err)
	}
	return http.DefaultClient.Do(r)
}

func query(v string) string { return "?v=" + url.QueryEscape(v) }

func TestPictures(t *testing.T) {
	const picture = "a picture"
	give := func(mediaType, content string, size int64) func() (photo.Image, error) {
		return func() (photo.Image, error) {
			return photo.Image{Type: mediaType, Size: size, Body: receive(strings.NewReader(content))}, nil
		}
	}
	refuse := func(err error) func() (photo.Image, error) {
		return func() (photo.Image, error) { return photo.Image{}, err }
	}
	good := give("image/webp", picture, int64(len(picture)))
	none := fmt.Errorf("get a picture: %w", fs.ErrNotExist)
	const no, failed = `{"code":"no_picture"}` + "\n", `{"code":"immich_failed"}` + "\n"
	for _, tt := range []struct {
		name, query string
		give        func() (photo.Image, error)
		code        int
		mediaType   string
		cache, body string
	}{
		{"with its v", query(kept), good, 200, "image/webp", forever, picture},
		{"without a v", "", good, 200, "image/webp", "no-store", picture},
		{"with an empty v", "?v=", good, 200, "image/webp", "no-store", picture},
		{"with the v of another version", query("6-" + thumbhash), good, 200, "image/webp", "no-store", picture},
		{"with the version written in another way", query("07-" + thumbhash), good, 200, "image/webp", "no-store", picture},
		{"with the version alone", query("7"), good, 200, "image/webp", "no-store", picture},
		{"with an empty thumbhash", query("7-"), good, 200, "image/webp", "no-store", picture},
		{"with a thumbhash that is none", query("7-???"), good, 200, "image/webp", "no-store", picture},
		{"with a v that was not escaped", "?v=" + kept, good, 200, "image/webp", "no-store", picture},
		{"with a thumbhash that is too long", query("7-" + strings.Repeat("AAAA", 22)), good, 200, "image/webp", "no-store", picture},
		{"of a size nobody knows", query(kept), give("image/webp", picture, -1), 200, "image/webp", "no-store", picture},
		{"of a type with arguments", query(kept), give("Image/JPEG; q=private", picture, 9), 200, "image/jpeg", forever, picture},
		{"longer than it said", query(kept), give("image/webp", picture+" and more", 9), 200, "image/webp", forever, picture},
		{"that is not there", query(kept), refuse(none), 404, "application/json", "no-store", no},
		{"that Immich fails to give", query(kept), refuse(errors.New("status 500")), 502, "application/json", "no-store", failed},
		{"that takes too long", query(kept), refuse(context.DeadlineExceeded), 502, "application/json", "no-store", failed},
		{"that is empty", query(kept), give("image/webp", "", 0), 502, "application/json", "no-store", failed},
		{"that can run a script", query(kept), give("image/svg+xml", picture, 9), 502, "application/json", "no-store", failed},
		{"that is a page", query(kept), give("text/html", picture, 9), 502, "application/json", "no-store", failed},
		{"of no type", query(kept), give("", picture, 9), 502, "application/json", "no-store", failed},
	} {
		for _, size := range []string{"thumb", "preview"} {
			t.Run(size+" "+tt.name, func(t *testing.T) {
				var bodies []*received
				srv, at, _ := serve(t, func(_ context.Context, asked string, id photo.ID) (photo.Image, error) {
					if asked != size || id != photoID {
						t.Errorf("asked for the %s of %s", asked, id)
					}
					img, err := tt.give()
					if body, ok := img.Body.(*received); ok {
						bodies = append(bodies, body)
					}
					return img, err
				})
				for _, method := range []string{"GET", "HEAD"} {
					r, err := ask(t, t.Context(), method, at+"/"+size+tt.query)
					if err != nil {
						t.Fatal(err)
					}
					b, err := io.ReadAll(r.Body)
					_ = r.Body.Close()
					want := tt.body
					if method == "HEAD" {
						want = ""
					}
					if err != nil || string(b) != want || r.StatusCode != tt.code {
						t.Errorf("%s: %d with %q, %v, want %d with %q", method, r.StatusCode, b, err, tt.code, want)
					}
					for name, want := range map[string]string{
						"Content-Type": tt.mediaType, "Cache-Control": tt.cache,
						"Content-Security-Policy": apiCSP, "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
					} {
						if got := r.Header.Values(name); !slices.Equal(got, []string{want}) {
							t.Errorf("%s: %s %q, want %q", method, name, got, want)
						}
					}
					if r.Header.Get(BuildHeader) == "" {
						t.Errorf("%s: no build", method)
					}
					if tt.cache == forever && r.ContentLength != int64(len(picture)) {
						t.Errorf("%s: a length of %d", method, r.ContentLength)
					}
				}
				srv.Close()
				for i, body := range bodies {
					select {
					case <-body.closed:
					default:
						t.Errorf("what Immich sent to request %d was not closed", i)
					}
				}
			})
		}
	}
}

func TestTypesOfPictures(t *testing.T) {
	for mediaType, code := range map[string]int{
		"image/avif": 200, "image/gif": 200, "image/jpeg": 200, "image/jxl": 200, "image/png": 200, "image/webp": 200,
		"image/svg+xml": 502, "image/": 502, "video/mp4": 502, "application/json": 502,
	} {
		_, at, _ := serve(t, func(context.Context, string, photo.ID) (photo.Image, error) {
			return photo.Image{Type: mediaType, Size: 1, Body: receive(strings.NewReader("1"))}, nil
		})
		r, err := ask(t, t.Context(), "GET", at+"/thumb")
		if err != nil {
			t.Fatal(err)
		}
		_ = r.Body.Close()
		if r.StatusCode != code {
			t.Errorf("%s: status %d, want %d", mediaType, r.StatusCode, code)
		}
	}
}

// deaf is a browser that is gone, though its request does not say so yet.
type deaf struct{ http.ResponseWriter }

func (deaf) Write([]byte) (int, error) { return 0, errors.New("write to 127.0.0.1: broken pipe") }

func TestFailuresOfTheBrowserAreNotLogged(t *testing.T) {
	log := &logged{}
	o := options(built())
	o.Log = slog.New(slog.NewTextHandler(log, nil))
	o.Pictures = pictures(func(context.Context, string, photo.ID) (photo.Image, error) {
		return photo.Image{Type: "image/webp", Size: 1, Body: receive(strings.NewReader("1"))}, nil
	})
	s, err := New(o)
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if err, ok := recover().(error); !ok || !errors.Is(err, http.ErrAbortHandler) {
			t.Errorf("ended with %v", err)
		}
		if got := log.String(); got != "" {
			t.Errorf("logged %q", got)
		}
	}()
	s.ServeHTTP(deaf{httptest.NewRecorder()}, httptest.NewRequest("GET", "/"+token+"/api/photo/"+photoID+"/thumb", nil))
}

// TestPictureIsPassedOnAsItComes has a picture whose second half is sent only
// after the first was seen by the browser.
func TestPictureIsPassedOnAsItComes(t *testing.T) {
	const half = 64 << 10
	seen := make(chan struct{})
	first := bytes.NewReader(make([]byte, half))
	rest := bytes.NewReader(make([]byte, half))
	_, at, _ := serve(t, func(ctx context.Context, _ string, _ photo.ID) (photo.Image, error) {
		wait := reader(func([]byte) (int, error) {
			select {
			case <-seen:
				return 0, io.EOF
			case <-ctx.Done():
				return 0, ctx.Err()
			}
		})
		return photo.Image{Type: "image/webp", Size: 2 * half, Body: receive(io.MultiReader(first, wait, rest))}, nil
	})
	r, err := ask(t, t.Context(), "GET", at+"/thumb"+query(kept))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = r.Body.Close() }()
	if _, err := io.ReadFull(r.Body, make([]byte, half)); err != nil {
		t.Fatal(err)
	}
	close(seen)
	if n, err := io.Copy(io.Discard, r.Body); err != nil || n != half {
		t.Errorf("then %d bytes, %v", n, err)
	}
}

// TestCutPictureDoesNotLookWhole cuts a picture off after its header is out,
// when it is too late for another status.
func TestCutPictureDoesNotLookWhole(t *testing.T) {
	const sent = 64 << 10
	for name, size := range map[string]int64{"of a known size": 2 * sent, "of a size nobody knows": -1} {
		t.Run(name, func(t *testing.T) {
			body := receive(io.MultiReader(
				bytes.NewReader(make([]byte, sent)),
				reader(func([]byte) (int, error) { return 0, errors.New("the connection was closed") }),
			))
			srv, at, log := serve(t, func(context.Context, string, photo.ID) (photo.Image, error) {
				return photo.Image{Type: "image/webp", Size: size, Body: body}, nil
			})
			r, err := ask(t, t.Context(), "GET", at+"/preview"+query(kept))
			if err != nil {
				t.Fatal(err)
			}
			n, err := io.Copy(io.Discard, r.Body)
			_ = r.Body.Close()
			if r.StatusCode != http.StatusOK || err == nil {
				t.Errorf("status %d, and %d bytes that look whole", r.StatusCode, n)
			}
			srv.Close()
			<-body.closed
			if got := log.String(); strings.Count(got, "\n") != 1 || !strings.Contains(got, "the connection was closed") {
				t.Errorf("logged %q", got)
			}
		})
	}
}

// TestLeavingStopsTheRequestToImmich leaves before Immich answers, and while
// it sends the picture.
func TestLeavingStopsTheRequestToImmich(t *testing.T) {
	for _, sending := range []bool{false, true} {
		t.Run(fmt.Sprintf("sending: %v", sending), func(t *testing.T) {
			asked, stopped := make(chan struct{}), make(chan struct{})
			wait := func(ctx context.Context) error {
				close(asked)
				<-ctx.Done()
				close(stopped)
				return ctx.Err()
			}
			var body *received
			srv, at, log := serve(t, func(ctx context.Context, _ string, _ photo.ID) (photo.Image, error) {
				if !sending {
					return photo.Image{}, wait(ctx)
				}
				body = receive(io.MultiReader(
					bytes.NewReader(make([]byte, 64<<10)),
					reader(func([]byte) (int, error) { return 0, wait(ctx) }),
				))
				return photo.Image{Type: "image/webp", Size: 1 << 20, Body: body}, nil
			})
			ctx, leave := context.WithCancel(t.Context())
			go func() {
				<-asked
				leave()
			}()
			if r, err := ask(t, ctx, "GET", at+"/thumb"+query(kept)); err == nil {
				_, _ = io.Copy(io.Discard, r.Body)
				_ = r.Body.Close()
			}
			<-stopped
			srv.Close()
			if sending {
				<-body.closed
			}
			if got := log.String(); got != "" {
				t.Errorf("logged %q", got)
			}
		})
	}
}

func TestFailuresOfImmichAreLoggedOnce(t *testing.T) {
	var answer error
	_, at, log := serve(t, func(context.Context, string, photo.ID) (photo.Image, error) {
		if answer != nil {
			return photo.Image{}, answer
		}
		return photo.Image{Type: "image/webp", Size: 1, Body: receive(strings.NewReader("1"))}, nil
	})
	down, refused := errors.New("no answer"), errors.New("status 403")
	for i, step := range []struct {
		answer error
		lines  int
	}{
		{fs.ErrNotExist, 0},
		{down, 1},
		{down, 1},
		{fs.ErrNotExist, 1},
		{down, 1},
		{refused, 2},
		{refused, 2},
		{nil, 2},
		{refused, 3},
	} {
		answer = step.answer
		r, err := ask(t, t.Context(), "GET", at+"/thumb"+query(kept))
		if err != nil {
			t.Fatal(err)
		}
		_, _ = io.Copy(io.Discard, r.Body)
		_ = r.Body.Close()
		if got := strings.Count(log.String(), "\n"); got != step.lines {
			t.Errorf("step %d, %v: %d lines, want %d", i, step.answer, got, step.lines)
		}
	}
	got := log.String()
	if !strings.Contains(got, "no answer") || !strings.Contains(got, "status 403") {
		t.Errorf("the reasons are not in the log: %s", got)
	}
	for _, secret := range []string{photoID, token, thumbhash, "127.0.0.1"} {
		if strings.Contains(got, secret) {
			t.Errorf("%q is in the log: %s", secret, got)
		}
	}
}
