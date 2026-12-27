// Command e2eserver runs minifoto for the tests that drive a browser. It
// takes no arguments and no settings from the environment: its files are in
// a temporary directory (TMPDIR says where those are), its Immich is a
// made-up one that it starts itself, and it listens on this machine only, so
// that a test cannot reach the real photos whatever it is started with.
//
// The first line of its standard input is the name of a set of photos in
// immichtest, such as ordinary. That is all it can be told. It prints
// {"url": "..."} when it is ready, and ends when its standard input does, so
// it never outlives the tests. From a shell:
//
//	{ echo ordinary; cat; } | bin/e2eserver
package main

import (
	"bufio"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net"
	"os"
	"path/filepath"
	"strings"

	"github.com/babarot/minifoto/backend/internal/app"
	"github.com/babarot/minifoto/backend/internal/config"
	"github.com/babarot/minifoto/backend/internal/immichtest"
	"github.com/babarot/minifoto/backend/internal/webui"
)

// longest is how much of the first line is read. No name is that long.
const longest = 64

func main() {
	log := slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: slog.LevelWarn}))
	if err := run(log, os.Stdin, os.Stdout); err != nil {
		log.Error("e2eserver", "error", err)
		os.Exit(1)
	}
}

func run(log *slog.Logger, stdin io.Reader, stdout io.Writer) error {
	in := bufio.NewReaderSize(stdin, longest)
	line, err := in.ReadSlice('\n')
	if errors.Is(err, io.EOF) {
		return nil
	}
	set, ok := immichtest.Named(strings.TrimSuffix(string(line), "\n"))
	if err != nil || !ok {
		return errors.New("the first line of the standard input is not the name of a set of photos")
	}

	dir, err := os.MkdirTemp("", "minifoto-e2e-")
	if err != nil {
		return err
	}
	defer func() { _ = os.RemoveAll(dir) }()

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go func() {
		_, _ = io.Copy(io.Discard, in)
		cancel()
	}()

	immich := immichtest.Start(immichtest.Options{Photos: immichtest.Photos(set)})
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
			_ = json.NewEncoder(stdout).Encode(map[string]string{"url": "http://" + addr.String() + "/" + token + "/"})
		},
	})
}
