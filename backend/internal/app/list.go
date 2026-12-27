package app

import (
	"context"
	"time"

	"github.com/babarot/minifoto/backend/internal/library"
	"github.com/babarot/minifoto/backend/internal/store"
	"github.com/babarot/minifoto/backend/internal/sync"
)

// shape names the form in which the server sends a month. There is none yet.
const shape = "0"

// list is the list of photos, and what keeps it up to date.
type list struct {
	library *library.Library
	syncer  *sync.Syncer
}

// newList makes the list, with what the file in the cache has of it.
func newList(o Options, photos sync.Immich) (*list, error) {
	file, err := store.NewList(o.Dirs.Cache)
	if err != nil {
		return nil, err
	}
	l := &list{library: library.New(shape)}
	l.syncer = sync.New(sync.Options{
		Immich: photos, File: file, Library: l.library, Log: o.Log,
		Now: time.Now, After: time.After, Every: time.Minute, Whole: 24 * time.Hour,
	})
	l.syncer.Restore()
	return l, nil
}

// start keeps the list up to date until stop is called, which returns when
// nothing is read or written any more.
func (l *list) start(ctx context.Context) (stop func()) {
	ctx, cancel := context.WithCancel(ctx)
	done := make(chan struct{})
	go func() {
		defer close(done)
		l.syncer.Run(ctx)
	}()
	return func() {
		cancel()
		<-done
	}
}
