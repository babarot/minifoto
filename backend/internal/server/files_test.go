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
	"slices"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/babarot/minifoto/backend/internal/photo"
)

// files stands for Immich as well, where a test is about more than pictures.
type files struct {
	pictures
	video func(ctx context.Context, id photo.ID, part *photo.Range) (photo.Video, error)
	info  func(ctx context.Context, id photo.ID) (photo.Info, error)
}

func (f files) Video(ctx context.Context, id photo.ID, part *photo.Range) (photo.Video, error) {
	return f.video(ctx, id, part)
}

func (f files) Info(ctx context.Context, id photo.ID) (photo.Info, error) { return f.info(ctx, id) }

func serveFiles(t *testing.T, p Pictures) (srv *httptest.Server, at string, log *logged) {
	t.Helper()
	log = &logged{}
	o := options(built())
	o.Pictures, o.Log = p, slog.New(slog.NewTextHandler(log, nil))
	s, err := New(o)
	if err != nil {
		t.Fatal(err)
	}
	srv = httptest.NewServer(s)
	t.Cleanup(srv.Close)
	return srv, srv.URL + "/" + token + "/api/photo/" + photoID, log
}

// askWith asks with a header, and gives the answer with its body.
func askWith(t *testing.T, method, at string, header http.Header) (*http.Response, string, error) {
	t.Helper()
	req, err := http.NewRequestWithContext(t.Context(), method, at, nil)
	if err != nil {
		t.Fatal(err)
	}
	if header != nil {
		req.Header = header
	}
	r, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	b, err := io.ReadAll(r.Body)
	_ = r.Body.Close()
	return r, string(b), err
}

// headersOf are the names of what an answer has besides what every one has.
func headersOf(r *http.Response) []string {
	var names []string
	for name := range r.Header {
		switch name {
		case BuildHeader, "Content-Security-Policy", "Date", "Referrer-Policy", "X-Content-Type-Options", "Cache-Control", "Content-Type":
		default:
			names = append(names, name)
		}
	}
	slices.Sort(names)
	return names
}

// wantSafe checks what every answer has, whatever is in it.
func wantSafe(t *testing.T, r *http.Response) {
	t.Helper()
	for name, want := range map[string]string{
		"Cache-Control": "no-store", "Content-Security-Policy": apiCSP, "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
	} {
		if got := r.Header.Values(name); !slices.Equal(got, []string{want}) {
			t.Errorf("%s %q, want %q", name, got, want)
		}
	}
}

// TestTypesOfFiles has every type go each way it can: a page or a picture
// with a script in it is only ever a file to save.
func TestTypesOfFiles(t *testing.T) {
	const octets = "application/octet-stream"
	for _, tt := range []struct {
		given, original, video, download string
	}{
		{"image/avif", "image/avif", "", "image/avif"},
		{"image/bmp", "image/bmp", "", "image/bmp"},
		{"image/gif", "image/gif", "", "image/gif"},
		{"image/heic", "image/heic", "", "image/heic"},
		{"image/heif", "image/heif", "", "image/heif"},
		{"image/jpeg", "image/jpeg", "", "image/jpeg"},
		{"Image/JPEG; q=private", "image/jpeg", "", "image/jpeg"},
		{"image/jxl", "image/jxl", "", "image/jxl"},
		{"image/png", "image/png", "", "image/png"},
		{"image/tiff", "image/tiff", "", "image/tiff"},
		{"image/webp", "image/webp", "", "image/webp"},
		{"video/3gpp", "", "video/3gpp", "video/3gpp"},
		{"video/mp2t", "", "video/mp2t", "video/mp2t"},
		{"video/mp4", "", "video/mp4", "video/mp4"},
		{"video/quicktime", "", "video/quicktime", "video/quicktime"},
		{"video/webm", "", "video/webm", "video/webm"},
		{"video/x-m4v", "", "video/x-m4v", "video/x-m4v"},
		{"video/x-matroska", "", "video/x-matroska", "video/x-matroska"},
		{"video/avi", "", "", octets},
		{"image/dng", "", "", octets},
		{"image/svg", "", "", octets},
		{"image/svg+xml", "", "", octets},
		{"text/html", "", "", octets},
		{"application/xhtml+xml", "", "", octets},
		{"text/xml", "", "", octets},
		{"application/pdf", "", "", octets},
		{"application/octet-stream", "", "", octets},
		{"made up\r\nX: y", "", "", octets},
		{"", "", "", octets},
	} {
		give := func() photo.Image {
			return photo.Image{Type: tt.given, Size: 7, Name: "a.svg", Body: receive(strings.NewReader("<html/>"))}
		}
		_, at, log := serveFiles(t, files{
			pictures: func(context.Context, string, photo.ID) (photo.Image, error) { return give(), nil },
			video: func(context.Context, photo.ID, *photo.Range) (photo.Video, error) {
				return photo.Video{Image: give()}, nil
			},
		})
		for way, want := range map[string]string{"original": tt.original, "video": tt.video, "download": tt.download} {
			r, body, err := askWith(t, "GET", at+"/"+way, nil)
			if err != nil {
				t.Fatal(err)
			}
			wantSafe(t, r)
			code, content := 200, "<html/>"
			if want == "" {
				code, want, content = 404, "application/json", `{"code":"no_picture"}`+"\n"
			}
			if got := r.Header.Get("Content-Type"); r.StatusCode != code || got != want || body != content {
				t.Errorf("%s of %q: %d, %s, %q", way, tt.given, r.StatusCode, got, body)
			}
			if saved := strings.HasPrefix(r.Header.Get("Content-Disposition"), "attachment;"); saved != (way == "download") {
				t.Errorf("%s of %q: to be saved: %v", way, tt.given, saved)
			}
		}
		if got := log.String(); got != "" {
			t.Errorf("%q: logged %s", tt.given, got)
		}
	}
}

func TestHeadersOfFiles(t *testing.T) {
	const content = "0123456789"
	give := func(mediaType string) photo.Image {
		return photo.Image{Type: mediaType, Size: 10, Name: "made-up", Body: receive(strings.NewReader(content))}
	}
	_, at, _ := serveFiles(t, files{
		pictures: func(context.Context, string, photo.ID) (photo.Image, error) { return give("image/jpeg"), nil },
		video: func(_ context.Context, _ photo.ID, part *photo.Range) (photo.Video, error) {
			if part != nil {
				t.Errorf("asked for %v", part)
			}
			return photo.Video{Image: give("video/mp4")}, nil
		},
	})
	for way, headers := range map[string][]string{
		"original": {"Content-Length"},
		"video":    {"Accept-Ranges", "Content-Length"},
		"download": {"Content-Disposition", "Content-Length"},
	} {
		// Only a video comes in parts, and only to GET
		for _, method := range []string{"GET", "HEAD"} {
			var header http.Header
			if way != "video" || method == "HEAD" {
				header = http.Header{"Range": {"bytes=2-3"}}
			}
			r, body, err := askWith(t, method, at+"/"+way, header)
			want := content
			if method == "HEAD" {
				want = ""
			}
			if err != nil || r.StatusCode != 200 || body != want || r.ContentLength != 10 {
				t.Errorf("%s %s: %d, %q of %d, %v", method, way, r.StatusCode, body, r.ContentLength, err)
			}
			wantSafe(t, r)
			if got := headersOf(r); !slices.Equal(got, headers) {
				t.Errorf("%s %s: headers %q, want %q", method, way, got, headers)
			}
		}
	}
}

func TestPartsOfAVideo(t *testing.T) {
	part := func(first, whole int64, content string) func(*photo.Range) (photo.Video, error) {
		return func(*photo.Range) (photo.Video, error) {
			img := photo.Image{Type: "video/mp4", Size: int64(len(content)), Body: receive(strings.NewReader(content))}
			return photo.Video{Image: img, Part: &photo.Part{First: first, Whole: whole}}, nil
		}
	}
	for _, tt := range []struct {
		name, ask string
		want      *photo.Range
		give      func(*photo.Range) (photo.Video, error)
		code      int
		of, body  string
	}{
		{"the first bytes, as Safari asks", "bytes=0-1", &photo.Range{First: 0, Last: 1}, part(0, 10, "01"), 206, "bytes 0-1/10", "01"},
		{"the rest", "bytes=4-", &photo.Range{First: 4, Last: -1}, part(4, 10, "456789"), 206, "bytes 4-9/10", "456789"},
		{"longer than it said", "bytes=0-1", &photo.Range{First: 0, Last: 1}, func(*photo.Range) (photo.Video, error) {
			img := photo.Image{Type: "video/mp4", Size: 2, Body: receive(strings.NewReader("01 and more"))}
			return photo.Video{Image: img, Part: &photo.Part{First: 0, Whole: 10}}, nil
		}, 206, "bytes 0-1/10", "01"},
		{"outside of it", "bytes=10-", &photo.Range{First: 10, Last: -1}, func(*photo.Range) (photo.Video, error) {
			return photo.Video{}, fmt.Errorf("get a video: %w", &photo.OutsideError{Whole: 10})
		}, 416, "bytes */10", `{"code":"no_such_range"}` + "\n"},
		{"all of it instead", "bytes=4-", &photo.Range{First: 4, Last: -1}, func(*photo.Range) (photo.Video, error) {
			return photo.Video{Image: photo.Image{Type: "video/mp4", Size: 3, Body: receive(strings.NewReader("all"))}}, nil
		}, 200, "", "all"},
		{"the last bytes, which nobody asks for", "bytes=-3", nil, func(*photo.Range) (photo.Video, error) {
			return photo.Video{Image: photo.Image{Type: "video/mp4", Size: 3, Body: receive(strings.NewReader("all"))}}, nil
		}, 200, "", "all"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			_, at, log := serveFiles(t, files{video: func(_ context.Context, id photo.ID, got *photo.Range) (photo.Video, error) {
				if id != photoID || (got == nil) != (tt.want == nil) || (got != nil && *got != *tt.want) {
					t.Errorf("asked for %v of %s, want %v", got, id, tt.want)
				}
				return tt.give(got)
			}})
			r, body, err := askWith(t, "GET", at+"/video", http.Header{"Range": {tt.ask}})
			if err != nil || r.StatusCode != tt.code || r.Header.Get("Content-Range") != tt.of || body != tt.body {
				t.Errorf("%d, %q of %q, %v", r.StatusCode, body, r.Header.Get("Content-Range"), err)
			}
			wantSafe(t, r)
			if got := r.Header.Get("Accept-Ranges"); got != "bytes" {
				t.Errorf("Accept-Ranges %q", got)
			}
			if got := log.String(); got != "" {
				t.Errorf("logged %s", got)
			}
		})
	}
}

func TestInfo(t *testing.T) {
	_, at, _ := serveFiles(t, files{info: func(_ context.Context, id photo.ID) (photo.Info, error) {
		if id != photoID {
			t.Errorf("asked about %s", id)
		}
		return photo.Info{Type: "image/heic", Width: 600, Height: 400, Name: `a "b".heic`}, nil
	}})
	r, body, err := askWith(t, "GET", at+"/info", nil)
	if want := `{"type":"image/heic","width":600,"height":400,"name":"a \"b\".heic"}` + "\n"; err != nil || r.StatusCode != 200 || body != want {
		t.Errorf("%d, %s, %v, want %s", r.StatusCode, body, err, want)
	}
	wantSafe(t, r)
}

// TestFailuresOfFiles has each way fail in the same manner, and the log tell
// why without telling of what.
func TestFailuresOfFiles(t *testing.T) {
	empty := func() photo.Image {
		return photo.Image{Type: "video/mp4", Name: "made-up-name", Body: receive(strings.NewReader(""))}
	}
	for _, tt := range []struct {
		err    error
		code   int
		body   string
		logged string
	}{
		{fmt.Errorf("get it: %w", fs.ErrNotExist), 404, `{"code":"no_picture"}` + "\n", ""},
		{errors.New("status 500"), 502, `{"code":"immich_failed"}` + "\n", "status 500"},
		{context.DeadlineExceeded, 502, `{"code":"immich_failed"}` + "\n", "deadline"},
		{nil, 502, `{"code":"immich_failed"}` + "\n", "empty"},
	} {
		for _, way := range []string{"original", "video", "download", "info"} {
			if way == "info" && tt.err == nil {
				continue
			}
			_, at, log := serveFiles(t, files{
				pictures: func(context.Context, string, photo.ID) (photo.Image, error) {
					img := empty()
					if way == "original" {
						img.Type = "image/jpeg"
					}
					return img, tt.err
				},
				video: func(context.Context, photo.ID, *photo.Range) (photo.Video, error) {
					return photo.Video{Image: empty()}, tt.err
				},
				info: func(context.Context, photo.ID) (photo.Info, error) { return photo.Info{Name: "made-up-name"}, tt.err },
			})
			r, body, err := askWith(t, "GET", at+"/"+way, http.Header{"Range": {"bytes=12345-"}})
			if err != nil || r.StatusCode != tt.code || body != tt.body {
				t.Errorf("%s with %v: %d, %q, %v", way, tt.err, r.StatusCode, body, err)
			}
			wantSafe(t, r)
			for _, name := range []string{"Content-Disposition", "Content-Range"} {
				if got := r.Header.Get(name); got != "" {
					t.Errorf("%s with %v: %s %q", way, tt.err, name, got)
				}
			}
			got := log.String()
			if (got == "") != (tt.logged == "") || !strings.Contains(got, tt.logged) {
				t.Errorf("%s with %v: logged %q", way, tt.err, got)
			}
			for _, secret := range []string{photoID, token, "made-up-name", "12345", "127.0.0.1"} {
				if strings.Contains(got, secret) {
					t.Errorf("%s: %q is in the log: %s", way, secret, got)
				}
			}
		}
	}
}

// TestALargeFileIsNotHeld has files of a gigabyte that never end. No more is
// read of one than the connection takes, and nothing once the browser left.
func TestALargeFileIsNotHeld(t *testing.T) {
	const size = 1 << 30
	for _, way := range []string{"original", "video", "part", "download"} {
		t.Run(way, func(t *testing.T) {
			var read atomic.Int64
			left := make(chan struct{})
			body := receive(reader(func(p []byte) (int, error) {
				read.Add(int64(len(p)))
				return len(p), nil
			}))
			give := func(ctx context.Context, mediaType string) photo.Image {
				context.AfterFunc(ctx, func() { close(left) })
				return photo.Image{Type: mediaType, Size: size, Name: "a", Body: body}
			}
			srv, at, log := serveFiles(t, files{
				pictures: func(ctx context.Context, _ string, _ photo.ID) (photo.Image, error) {
					return give(ctx, "image/jpeg"), nil
				},
				video: func(ctx context.Context, _ photo.ID, part *photo.Range) (photo.Video, error) {
					v := photo.Video{Image: give(ctx, "video/mp4")}
					if part != nil {
						v.Part = &photo.Part{First: part.First, Whole: size + part.First}
					}
					return v, nil
				},
			})
			ctx, leave := context.WithCancel(t.Context())
			defer leave()
			req, err := http.NewRequestWithContext(ctx, "GET", at+"/"+strings.Replace(way, "part", "video", 1), nil)
			if err != nil {
				t.Fatal(err)
			}
			if way == "part" {
				req.Header.Set("Range", "bytes=5-")
			}
			r, err := http.DefaultClient.Do(req)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := io.ReadFull(r.Body, make([]byte, 100_000)); err != nil {
				t.Fatal(err)
			}
			leave()
			_ = r.Body.Close()
			<-left
			<-body.closed
			srv.Close()
			// Far less than all of it: what fits between the two ends
			if n := read.Load(); n > size/4 {
				t.Errorf("%d bytes were read", n)
			}
			if got := log.String(); got != "" {
				t.Errorf("logged %s", got)
			}
		})
	}
}

func TestACutFileDoesNotLookWhole(t *testing.T) {
	const sent = 64 << 10
	for _, way := range []string{"original", "video", "download"} {
		body := receive(io.MultiReader(
			bytes.NewReader(make([]byte, sent)),
			reader(func([]byte) (int, error) { return 0, errors.New("the connection was closed") }),
		))
		_, at, log := serveFiles(t, files{
			pictures: func(context.Context, string, photo.ID) (photo.Image, error) {
				return photo.Image{Type: "image/jpeg", Size: 2 * sent, Name: "made-up-name", Body: body}, nil
			},
			video: func(context.Context, photo.ID, *photo.Range) (photo.Video, error) {
				return photo.Video{
					Image: photo.Image{Type: "video/mp4", Size: 2 * sent, Body: body},
					Part:  &photo.Part{First: 5, Whole: 3 * sent},
				}, nil
			},
		})
		r, got, err := askWith(t, "GET", at+"/"+way, http.Header{"Range": {"bytes=5-"}})
		if err == nil {
			t.Errorf("%s: %d, and %d bytes that look whole", way, r.StatusCode, len(got))
		}
		<-body.closed
		if l := log.String(); strings.Count(l, "\n") != 1 || !strings.Contains(l, "the connection was closed") || strings.Contains(l, "made-up-name") {
			t.Errorf("%s: logged %q", way, l)
		}
	}
}
