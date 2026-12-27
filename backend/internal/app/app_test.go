package app

import (
	"bytes"
	"context"
	"image/jpeg"
	"io"
	"log/slog"
	"maps"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/babarot/minifoto/backend/internal/config"
	immichclient "github.com/babarot/minifoto/backend/internal/immich"
	"github.com/babarot/minifoto/backend/internal/immichtest"
	"github.com/babarot/minifoto/backend/internal/version"
)

func TestDirectoriesMustBeGiven(t *testing.T) {
	for _, args := range [][]string{
		nil,
		{"-config-dir", "c"},
		{"-config-dir", "c", "-data-dir", "d"},
	} {
		if _, err := parse(args, io.Discard); err == nil || !strings.Contains(err.Error(), "give -config-dir") {
			t.Errorf("%q: got %v", args, err)
		}
	}
}

func TestMainPrintsTheVersion(t *testing.T) {
	line := "minifoto " + version.String() + "\n"
	for _, tt := range []struct {
		name   string
		args   []string
		code   int
		stdout string
	}{
		{"alone", []string{"--version"}, 0, line},
		{"with one dash", []string{"-version"}, 0, line},
		{"without reading the settings", []string{"-config-dir", "no-such-dir", "-data-dir", "d", "-cache-dir", "c", "--version"}, 0, line},
		{"with an argument it does not know", []string{"--version", "more"}, 2, ""},
	} {
		t.Run(tt.name, func(t *testing.T) {
			var stdout, stderr bytes.Buffer
			code := Main(tt.args, &stdout, &stderr)
			if code != tt.code || stdout.String() != tt.stdout {
				t.Errorf("got %d and %q, want %d and %q", code, stdout.String(), tt.code, tt.stdout)
			}
			if (stderr.Len() > 0) != (tt.code != 0) {
				t.Errorf("got %q on stderr", stderr.String())
			}
		})
	}
}

func TestRunRefusesUnsafeSettings(t *testing.T) {
	good := config.NewSecret("test-token-test-token-00")
	const immich = "http://127.0.0.1:1"
	key := config.NewSecret("made-up")
	for name, c := range map[string]config.Config{
		"no token":      {Listen: "127.0.0.1:0", ImmichURL: immich, ImmichKey: key},
		"a short token": {Listen: "127.0.0.1:0", ImmichURL: immich, ImmichKey: key, Token: config.NewSecret("short")},
		"every address": {Listen: "0.0.0.0:0", ImmichURL: immich, ImmichKey: key, Token: good},
		"no address":    {Listen: ":0", ImmichURL: immich, ImmichKey: key, Token: good},
		"no Immich":     {Listen: "127.0.0.1:0", ImmichKey: key, Token: good},
		"no API key":    {Listen: "127.0.0.1:0", ImmichURL: immich, Token: good},
	} {
		// Over before it starts, so that a server that does start ends
		ctx, cancel := context.WithCancel(t.Context())
		cancel()
		err := Run(ctx, Options{Config: c, Dirs: Dirs{Cache: t.TempDir()}, UI: fstest.MapFS{}, Log: slog.New(slog.DiscardHandler)})
		if err == nil {
			t.Errorf("%s: it ran", name)
		}
	}
}

func TestRunRefusesToWriteAnywhere(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	err := Run(ctx, Options{
		Config: config.Config{
			Listen: "127.0.0.1:0", ImmichURL: "http://127.0.0.1:1", ImmichKey: config.NewSecret("made-up"),
			Token: config.NewSecret("test-token-test-token-00"),
		},
		UI: fstest.MapFS{}, Log: slog.New(slog.DiscardHandler),
	})
	if err == nil {
		t.Error("it ran without a directory for the list")
	}
}

func TestRunServesUntilDone(t *testing.T) {
	cache := t.TempDir()
	const token = "test-token-test-token-00"
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	ready := make(chan net.Addr, 1)
	done := make(chan error, 1)
	go func() {
		done <- Run(ctx, Options{
			Config: config.Config{
				Listen:    "127.0.0.1:0",
				ImmichURL: "http://127.0.0.1:1",
				Token:     config.NewSecret(token),
				ImmichKey: config.NewSecret("made-up"),
			},
			Dirs:  Dirs{Cache: cache},
			UI:    fstest.MapFS{},
			Log:   slog.New(slog.DiscardHandler),
			Ready: func(a net.Addr) { ready <- a },
		})
	}()
	select {
	case err := <-done:
		t.Fatal(err)
	case a := <-ready:
		r, err := http.Get("http://" + a.String() + "/" + token + "/api/status")
		if err != nil {
			t.Fatal(err)
		}
		_ = r.Body.Close()
		if r.StatusCode != http.StatusOK {
			t.Errorf("status %d", r.StatusCode)
		}
	}
	http.DefaultClient.CloseIdleConnections()
	cancel()
	if err := <-done; err != nil {
		t.Error(err)
	}
}

// run runs minifoto in front of an Immich until the test ends, and gives the
// URL of its API.
func run(t *testing.T, immich *immichtest.Immich, key string) string {
	t.Helper()
	const token = "test-token-test-token-00"
	cache := t.TempDir()
	ctx, cancel := context.WithCancel(context.Background())
	ready, done := make(chan net.Addr, 1), make(chan error, 1)
	go func() {
		done <- Run(ctx, Options{
			Config: config.Config{
				Listen:           "127.0.0.1:0",
				ImmichURL:        immich.URL(),
				Token:            config.NewSecret(token),
				ImmichKey:        config.NewSecret(key),
				ThumbnailVersion: 3,
			},
			Dirs:  Dirs{Cache: cache},
			UI:    fstest.MapFS{},
			Log:   slog.New(slog.DiscardHandler),
			Ready: func(a net.Addr) { ready <- a },
		})
	}()
	select {
	case err := <-done:
		cancel()
		t.Fatal(err)
		return ""
	case a := <-ready:
		t.Cleanup(func() {
			http.DefaultClient.CloseIdleConnections()
			cancel()
			if err := <-done; err != nil {
				t.Error(err)
			}
		})
		return "http://" + a.String() + "/" + token + "/api/"
	}
}

func TestPicturesOfImmich(t *testing.T) {
	const id = "00000001-0000-4000-8000-000000000001"
	immich := immichtest.Start(immichtest.Options{Photos: []immichtest.Photo{
		{ID: id, FileName: "made-up-name.jpg", Width: 3000, Height: 2000, NoThumbnail: true},
	}})
	defer immich.Close()
	fetch := func(at string) (*http.Response, []byte) {
		t.Helper()
		r, err := http.Get(at)
		if err != nil {
			t.Fatal(err)
		}
		b, err := io.ReadAll(r.Body)
		_ = r.Body.Close()
		if err != nil {
			t.Fatal(err)
		}
		return r, b
	}
	api := run(t, immich, immichtest.Key) + "photo/" + id + "/"
	const v = "?v=3-AQIDBAU%3D"
	want := func(when, at string, code int, cache string) []byte {
		t.Helper()
		r, b := fetch(at)
		if got := r.Header.Get("Cache-Control"); r.StatusCode != code || got != cache {
			t.Errorf("%s: %d with %q, want %d with %q", when, r.StatusCode, got, code, cache)
		}
		return b
	}
	const forever = "private, max-age=31536000, immutable"

	want("before the pictures are made", api+"thumb"+v, 404, "no-store")
	immich.Change(id, func(p *immichtest.Photo) { p.NoThumbnail = false })
	for size, width := range map[string]int{"thumb": 375, "preview": 1440} {
		b := want(size, api+size+v, 200, forever)
		if d, err := jpeg.DecodeConfig(bytes.NewReader(b)); err != nil || d.Width != width {
			t.Errorf("%s: a width of %d, %v, want %d", size, d.Width, err, width)
		}
	}
	want("with another version", api+"thumb?v=2-AQIDBAU%3D", 200, "no-store")

	// Immich sends the name of the file along
	r, _ := fetch(api + "thumb" + v)
	names := slices.Sorted(maps.Keys(r.Header))
	if known := []string{
		"Cache-Control", "Content-Length", "Content-Security-Policy", "Content-Type", "Date",
		"Referrer-Policy", "X-Content-Type-Options", "X-Minifoto-Build",
	}; !slices.Equal(names, known) {
		t.Errorf("headers %q, want %q", names, known)
	}

	immich.Stop()
	want("while Immich is down", api+"thumb"+v, 502, "no-store")
	immich.Resume()
	want("when Immich is back", api+"thumb"+v, 200, forever)
	want("with a key Immich refuses", run(t, immich, "another")+"photo/"+id+"/thumb"+v, 502, "no-store")
}

// TestTheListIsKept starts minifoto once with Immich, and then without.
func TestTheListIsKept(t *testing.T) {
	immich := immichtest.Start(immichtest.Options{Photos: immichtest.Photos(immichtest.Ordinary)})
	defer immich.Close()
	o := Options{
		Config: config.Config{
			Listen:    "127.0.0.1:0",
			ImmichURL: immich.URL(),
			Token:     config.NewSecret("test-token-test-token-00"),
			ImmichKey: config.NewSecret(immichtest.Key),
		},
		Dirs: Dirs{Cache: t.TempDir()},
		UI:   fstest.MapFS{},
		Log:  slog.New(slog.DiscardHandler),
	}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	done := make(chan error, 1)
	go func() { done <- Run(ctx, o) }()
	dir := filepath.Join(o.Dirs.Cache, "library")
	for end := time.Now().Add(20 * time.Second); ; time.Sleep(5 * time.Millisecond) {
		if _, err := os.Stat(filepath.Join(dir, "photos.jsonl")); err == nil {
			break
		}
		if time.Now().After(end) {
			t.Fatal("the list is not written")
		}
	}
	cancel()
	if err := <-done; err != nil {
		t.Error(err)
	}
	if files, err := os.ReadDir(dir); err != nil || len(files) != 1 {
		t.Errorf("left %v, %v", files, err)
	}

	immich.Stop()
	client, err := immichclient.New(immich.URL(), o.Config.ImmichKey)
	if err != nil {
		t.Fatal(err)
	}
	l, err := newList(o, client)
	if err != nil {
		t.Fatal(err)
	}
	photos := 0
	for _, month := range l.library.Photos() {
		photos += len(month)
	}
	if want := len(immichtest.Photos(immichtest.Ordinary)); !l.syncer.Ready() || photos != want {
		t.Errorf("%d photos without Immich, want %d", photos, want)
	}
}
