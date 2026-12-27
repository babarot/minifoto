package app

import (
	"bytes"
	"context"
	"encoding/json"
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
	"sync"
	"testing"
	"testing/fstest"
	"time"

	"github.com/babarot/minifoto/backend/internal/config"
	immichclient "github.com/babarot/minifoto/backend/internal/immich"
	"github.com/babarot/minifoto/backend/internal/immichtest"
	"github.com/babarot/minifoto/backend/internal/server"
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

// start runs minifoto, and gives the URL of its API and what ends it. The
// test ends it if nothing else does.
func start(t *testing.T, o Options) (api string, stop func()) {
	t.Helper()
	const token = "test-token-test-token-00"
	o.Config.Listen, o.Config.Token = "127.0.0.1:0", config.NewSecret(token)
	o.UI = fstest.MapFS{}
	if o.Log == nil {
		o.Log = slog.New(slog.DiscardHandler)
	}
	ctx, cancel := context.WithCancel(context.Background())
	ready, done := make(chan net.Addr, 1), make(chan error, 1)
	o.Ready = func(a net.Addr) { ready <- a }
	go func() { done <- Run(ctx, o) }()
	select {
	case err := <-done:
		cancel()
		t.Fatal(err)
		return "", nil
	case a := <-ready:
		stop = sync.OnceFunc(func() {
			http.DefaultClient.CloseIdleConnections()
			cancel()
			if err := <-done; err != nil {
				t.Error(err)
			}
		})
		t.Cleanup(stop)
		return "http://" + a.String() + "/" + token + "/api/", stop
	}
}

// run runs minifoto in front of an Immich until the test ends, and gives the
// URL of its API.
func run(t *testing.T, immich *immichtest.Immich, key string) string {
	t.Helper()
	api, _ := start(t, Options{
		Config: config.Config{ImmichURL: immich.URL(), ImmichKey: config.NewSecret(key), ThumbnailVersion: 3},
		Dirs:   Dirs{Cache: t.TempDir()},
	})
	return api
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

// fetch gives the status and the body of an answer.
func fetch(t *testing.T, at string) (int, []byte) {
	t.Helper()
	r, err := http.Get(at)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = r.Body.Close() }()
	b, err := io.ReadAll(r.Body)
	if err != nil {
		t.Fatal(err)
	}
	return r.StatusCode, b
}

// skeleton waits until the one of the library is as it should be.
func skeleton(t *testing.T, api string, good func(server.Skeleton) bool) server.Skeleton {
	t.Helper()
	for end := time.Now().Add(20 * time.Second); ; time.Sleep(5 * time.Millisecond) {
		code, b := fetch(t, api+"view/library")
		var s server.Skeleton
		if err := json.Unmarshal(b, &s); err != nil || code != http.StatusOK {
			t.Fatalf("%d, %v", code, err)
		}
		if good(s) {
			return s
		}
		if time.Now().After(end) {
			t.Fatal("the skeleton does not become what it should be")
		}
	}
}

func isReady(s server.Skeleton) bool { return s.Ready }

func monthURL(api string, m server.SkeletonMonth) string {
	return api + "view/library/" + m.Month + "?v=" + m.Version
}

func TestAChangeInImmichIsSeen(t *testing.T) {
	const id = "00000001-0000-4000-8000-000000000001"
	taken := time.Date(2031, 4, 5, 12, 0, 0, 0, time.UTC)
	immich := immichtest.Start(immichtest.Options{Photos: []immichtest.Photo{
		{ID: id, FileName: "made-up-name.jpg", Taken: taken, Added: taken, Updated: taken, Width: 3000, Height: 2000},
	}})
	defer immich.Close()
	look := make(chan time.Time)
	var log bytes.Buffer
	api, stop := start(t, Options{
		Config: config.Config{ImmichURL: immich.URL(), ImmichKey: config.NewSecret(immichtest.Key)},
		Dirs:   Dirs{Cache: t.TempDir()},
		Log:    slog.New(slog.NewTextHandler(&log, &slog.HandlerOptions{Level: slog.LevelDebug})),
		after:  func(time.Duration) <-chan time.Time { return look },
	})
	before := skeleton(t, api, isReady).Months[0]
	loved := func(at server.SkeletonMonth, code int) bool {
		t.Helper()
		got, b := fetch(t, monthURL(api, at))
		if got != code {
			t.Fatalf("%d, want %d", got, code)
		}
		var m server.Month
		if err := json.Unmarshal(b, &m); err != nil {
			t.Fatal(err)
		}
		return code == http.StatusOK && m.Loved[0]
	}
	if loved(before, 200) {
		t.Error("loved before it was")
	}

	immich.Change(id, func(p *immichtest.Photo) { p.Favorite = true })
	look <- time.Now()
	after := skeleton(t, api, func(s server.Skeleton) bool { return s.Months[0].Version != before.Version }).Months[0]
	if !loved(after, 200) {
		t.Error("not loved after it was")
	}
	loved(before, 409)

	stop()
	for _, secret := range []string{id, "2031", "view", "test-token", immichtest.Key} {
		if strings.Contains(log.String(), secret) {
			t.Errorf("the log has %q in it: %s", secret, &log)
		}
	}
}

func TestTheListIsServedWithoutImmich(t *testing.T) {
	immich := immichtest.Start(immichtest.Options{Photos: immichtest.Photos(immichtest.Ordinary)})
	defer immich.Close()
	o := Options{
		Config: config.Config{ImmichURL: immich.URL(), ImmichKey: config.NewSecret(immichtest.Key)},
		Dirs:   Dirs{Cache: t.TempDir()},
	}
	// all is every answer there is
	all := func(api string) map[string]string {
		found := map[string]string{}
		_, b := fetch(t, api+"view/library")
		found["skeleton"] = string(b)
		for _, m := range skeleton(t, api, isReady).Months {
			code, b := fetch(t, monthURL(api, m))
			if code != http.StatusOK {
				t.Errorf("a month: %d", code)
			}
			found[m.Month] = string(b)
		}
		return found
	}
	api, stop := start(t, o)
	skeleton(t, api, isReady)
	want := all(api)
	for end := time.Now().Add(20 * time.Second); ; time.Sleep(5 * time.Millisecond) {
		if _, err := os.Stat(filepath.Join(o.Dirs.Cache, "library", "photos.jsonl")); err == nil {
			break
		}
		if time.Now().After(end) {
			t.Fatal("the list is not written")
		}
	}
	stop()

	immich.Stop()
	api, _ = start(t, o)
	if got := all(api); len(want) < 2 || !maps.Equal(got, want) {
		t.Errorf("%d answers without Immich that differ from the %d with it", len(got), len(want))
	}

	// Without a file either, it does not say that there are no photos
	o.Dirs.Cache = t.TempDir()
	api, _ = start(t, o)
	if got := skeleton(t, api, func(server.Skeleton) bool { return true }); got.Ready {
		t.Error("ready without having read anything")
	}
}
