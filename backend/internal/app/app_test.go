package app

import (
	"context"
	"io"
	"log/slog"
	"net"
	"net/http"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/babarot/minifoto/backend/internal/config"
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

func TestRunServesUntilDone(t *testing.T) {
	const token = "test-token-test-token-00"
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	ready := make(chan net.Addr, 1)
	done := make(chan error, 1)
	go func() {
		done <- Run(ctx, Options{
			Config: config.Config{Listen: "127.0.0.1:0", Token: token},
			UI:     fstest.MapFS{},
			Log:    slog.New(slog.DiscardHandler),
			Ready:  func(a net.Addr) { ready <- a },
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
