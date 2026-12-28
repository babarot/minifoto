// Package app puts minifoto together and runs it.
package app

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/babarot/minifoto/backend/internal/config"
	"github.com/babarot/minifoto/backend/internal/immich"
	"github.com/babarot/minifoto/backend/internal/server"
	"github.com/babarot/minifoto/backend/internal/version"
	"github.com/babarot/minifoto/backend/internal/webui"
)

// Dirs are where a server keeps what it writes.
type Dirs struct {
	// Data holds what cannot be made again, and is to be backed up.
	Data string
	// Cache holds what is read from Immich again when it is lost.
	Cache string
}

// Options are everything Run needs. It reads nothing from the environment,
// so what is not given here cannot reach it.
type Options struct {
	Config config.Config
	Dirs   Dirs
	UI     fs.FS
	Log    *slog.Logger
	// Ready is called with the address the server listens on.
	Ready func(addr net.Addr)
	// after is how the list waits until it looks for changes again. It is
	// time.After if nothing is given, and is for tests, which cannot wait.
	after func(time.Duration) <-chan time.Time
}

// errVersion is what parse gives when the version is asked for, as it gives
// flag.ErrHelp for the help.
var errVersion = errors.New("the version was asked for")

// Main runs minifoto from the command line, and gives the exit code.
func Main(args []string, stdout, stderr io.Writer) int {
	log := slog.New(slog.NewTextHandler(stderr, nil))
	opts, err := parse(args, stderr)
	if errors.Is(err, flag.ErrHelp) {
		return 0
	}
	if errors.Is(err, errVersion) {
		fmt.Fprintln(stdout, "minifoto", version.String())
		return 0
	}
	if err != nil {
		fmt.Fprintln(stderr, "minifoto:", err)
		return 2
	}
	opts.UI, opts.Log = webui.FS(), log
	opts.Ready = func(addr net.Addr) { log.Info("listening", "addr", addr.String()) }

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := Run(ctx, opts); err != nil {
		log.Error("stopped", "error", err)
		return 1
	}
	return 0
}

// parse has no default for a directory on purpose: a server started without
// thinking of it must not write to the files of the real one.
func parse(args []string, stderr io.Writer) (Options, error) {
	fl := flag.NewFlagSet("minifoto", flag.ContinueOnError)
	fl.SetOutput(stderr)
	dir := fl.String("config-dir", "", "directory of config.json, url-token and immich-api-key (required)")
	data := fl.String("data-dir", "", "directory of what cannot be made again (required)")
	cache := fl.String("cache-dir", "", "directory of what is made again when lost (required)")
	ver := fl.Bool("version", false, "print the version and exit")
	if err := fl.Parse(args); err != nil {
		return Options{}, err
	}
	if fl.NArg() > 0 {
		return Options{}, fmt.Errorf("unexpected argument %q", fl.Arg(0))
	}
	if *ver {
		return Options{}, errVersion
	}
	if *dir == "" || *data == "" || *cache == "" {
		return Options{}, errors.New("give -config-dir, -data-dir and -cache-dir")
	}
	c, err := config.Load(*dir)
	if err != nil {
		return Options{}, err
	}
	return Options{Config: c, Dirs: Dirs{Data: *data, Cache: *cache}}, nil
}

// Run serves until ctx is done.
func Run(ctx context.Context, o Options) error {
	if err := o.Config.Check(); err != nil {
		return err
	}
	photos, err := immich.New(o.Config.ImmichURL, o.Config.ImmichKey)
	if err != nil {
		return err
	}
	list, err := newList(o, photos)
	if err != nil {
		return err
	}
	h, err := server.New(server.Options{
		Token:            o.Config.Token.Reveal(),
		UI:               o.UI,
		Log:              o.Log,
		Pictures:         photos,
		ThumbnailVersion: o.Config.ThumbnailVersion,
		Library:          list.library,
		Ready:            list.syncer.Ready,
	})
	if err != nil {
		return err
	}
	ln, err := (&net.ListenConfig{}).Listen(ctx, "tcp", o.Config.Listen)
	if err != nil {
		return err
	}
	defer list.start(ctx)()
	srv := &http.Server{
		Handler:           h,
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       2 * time.Minute,
		// There is no WriteTimeout: a video that is paused may take hours. A
		// device that is gone is noticed by the keep-alive of TCP
		ErrorLog: slog.NewLogLogger(o.Log.Handler(), slog.LevelDebug),
	}
	done := make(chan error, 1)
	go func() { done <- srv.Serve(ln) }()
	if o.Ready != nil {
		o.Ready(ln.Addr())
	}
	select {
	case err := <-done:
		return err
	case <-ctx.Done():
	}
	// ctx is over, and the requests still running get a while of their own
	stop, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	if err := srv.Shutdown(stop); err != nil {
		return srv.Close()
	}
	return nil
}
