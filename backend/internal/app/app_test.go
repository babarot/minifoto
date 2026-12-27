package app

import (
	"bytes"
	"context"
	"io"
	"log/slog"
	"net"
	"net/http"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/babarot/minifoto/backend/internal/config"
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
		err := Run(ctx, Options{Config: c, UI: fstest.MapFS{}, Log: slog.New(slog.DiscardHandler)})
		if err == nil {
			t.Errorf("%s: it ran", name)
		}
	}
}

func TestRunServesUntilDone(t *testing.T) {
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
