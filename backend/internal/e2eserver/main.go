// Command e2eserver runs minifoto for the tests that drive a browser. It
// takes no arguments and no settings from the environment: its files are in
// a temporary directory (TMPDIR says where those are), its Immich is a
// made-up one that it starts itself, and it listens on this machine only, so
// that a test cannot reach the real photos whatever it is started with.
//
// It prints {"url": "..."} when it is ready, and ends when its standard
// input does, so it never outlives the tests.
package main

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"io"
	"log/slog"
	"net"
	"os"
	"path/filepath"

	"github.com/babarot/minifoto/backend/internal/app"
	"github.com/babarot/minifoto/backend/internal/config"
	"github.com/babarot/minifoto/backend/internal/immichtest"
	"github.com/babarot/minifoto/backend/internal/webui"
)

func main() {
	log := slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: slog.LevelWarn}))
	if err := run(log); err != nil {
		log.Error("e2eserver", "error", err)
		os.Exit(1)
	}
}

func run(log *slog.Logger) error {
	dir, err := os.MkdirTemp("", "minifoto-e2e-")
	if err != nil {
		return err
	}
	defer func() { _ = os.RemoveAll(dir) }()

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go func() {
		_, _ = io.Copy(io.Discard, os.Stdin)
		cancel()
	}()

	immich := immichtest.Start(immichtest.Options{Photos: immichtest.Photos(immichtest.Ordinary)})
	defer immich.Close()

	token := rand.Text()
	return app.Run(ctx, app.Options{
		Config: config.Config{
			Listen:    "127.0.0.1:0",
			ImmichURL: immich.URL(),
			Token:     config.NewSecret(token),
			ImmichKey: config.NewSecret(immichtest.Key),
		},
		Dirs: app.Dirs{Data: filepath.Join(dir, "data"), Cache: filepath.Join(dir, "cache")},
		UI:   webui.FS(),
		Log:  log,
		Ready: func(addr net.Addr) {
			_ = json.NewEncoder(os.Stdout).Encode(map[string]string{"url": "http://" + addr.String() + "/" + token + "/"})
		},
	})
}
