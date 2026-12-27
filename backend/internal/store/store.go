// Package store keeps in files what has to be there after a restart. It
// writes nowhere but in the directory it is given, and only the owner can
// read what it writes.
//
// Its errors hold no path and nothing that was in a file, so they may be
// logged as they are.
package store

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"time"

	"github.com/babarot/minifoto/backend/internal/photo"
)

// format goes up when the lines of the file change, or what they mean. A file
// of another format is not read: it is made again from Immich.
const format = 1

var monthShape = regexp.MustCompile(`^[0-9]{4}-(0[1-9]|1[0-2])$`)

// List is the file that keeps the list of photos while minifoto is not
// running.
//
// It has one JSON value in a line: the format, then a line for each month,
// then how many months there are. A file without the last line was cut short.
type List struct {
	dir, file string
}

// NewList keeps the file below dir, which need not be there yet. There is no
// default.
func NewList(dir string) (*List, error) {
	if dir == "" {
		return nil, errors.New("store: no directory for the list of photos")
	}
	// A directory of its own can be closed to others. The one given may hold
	// more than what minifoto put there
	dir = filepath.Join(dir, "library")
	return &List{dir: dir, file: filepath.Join(dir, "photos.jsonl")}, nil
}

type head struct {
	Format int `json:"format"`
}

type month struct {
	Month  photo.Month `json:"month"`
	Photos []entry     `json:"photos"`
}

type tail struct {
	Months int `json:"months"`
}

// entry is a photo.Photo. Its times are in milliseconds since 1970, which is
// as fine as those of a photo.Photo are.
type entry struct {
	ID        photo.ID      `json:"id"`
	Local     int64         `json:"local"`
	Added     int64         `json:"added"`
	Ratio     float64       `json:"ratio"`
	Thumbhash string        `json:"thumbhash,omitempty"`
	Loved     bool          `json:"loved,omitempty"`
	Video     bool          `json:"video,omitempty"`
	Length    time.Duration `json:"length,omitempty"`
	City      string        `json:"city,omitempty"`
	Located   bool          `json:"located,omitempty"`
	Lat       float64       `json:"lat,omitempty"`
	Lon       float64       `json:"lon,omitempty"`
}

func toEntry(p photo.Photo) entry {
	return entry{
		ID: p.ID, Local: p.Local.UnixMilli(), Added: p.Added.UnixMilli(), Ratio: p.Ratio, Thumbhash: p.Thumbhash,
		Loved: p.Loved, Video: p.Video, Length: p.Length, City: p.City, Located: p.Located, Lat: p.Lat, Lon: p.Lon,
	}
}

func (e entry) photo() photo.Photo {
	return photo.Photo{
		ID: e.ID, Local: time.UnixMilli(e.Local).UTC(), Added: time.UnixMilli(e.Added).UTC(), Ratio: e.Ratio, Thumbhash: e.Thumbhash,
		Loved: e.Loved, Video: e.Video, Length: e.Length, City: e.City, Located: e.Located, Lat: e.Lat, Lon: e.Lon,
	}
}

// Load gives what Save wrote last. The error is fs.ErrNotExist when there is
// no file. After any other error the file is of no use, and the next Save
// takes its place.
func (l *List) Load() (map[photo.Month][]photo.Photo, error) {
	const doing = "read the list of photos"
	f, err := os.Open(l.file)
	if err != nil {
		return nil, failed(doing, err)
	}
	defer func() { _ = f.Close() }()
	months, err := read(f)
	if err != nil {
		return nil, failed(doing, err)
	}
	return months, nil
}

var (
	errBroken = errors.New("the file is broken")
	errFormat = errors.New("the file has another format")
)

func read(r io.Reader) (map[photo.Month][]photo.Photo, error) {
	// Not a reader of lines, which has a limit to how long a line may be: a
	// month can have megabytes
	dec := json.NewDecoder(r)
	var h head
	if err := dec.Decode(&h); err != nil {
		return nil, err
	}
	if h.Format != format {
		return nil, errFormat
	}
	months := map[photo.Month][]photo.Photo{}
	for {
		var line struct {
			month
			Months *int `json:"months"`
		}
		if err := dec.Decode(&line); err != nil {
			return nil, err
		}
		if line.Months != nil {
			if *line.Months != len(months) || dec.More() {
				return nil, errBroken
			}
			return months, nil
		}
		if !monthShape.MatchString(string(line.Month)) || months[line.Month] != nil || len(line.Photos) == 0 {
			return nil, errBroken
		}
		photos := make([]photo.Photo, len(line.Photos))
		for i, e := range line.Photos {
			if e.ID == "" || e.Ratio <= 0 {
				return nil, errBroken
			}
			photos[i] = e.photo()
		}
		months[line.Month] = photos
	}
}

// Save puts months in the place of what was there. If it fails, or ctx is
// done before the end, what was there stays. Whenever the power goes, one of
// the two is there as a whole.
func (l *List) Save(ctx context.Context, months map[photo.Month][]photo.Photo) error {
	const doing = "write the list of photos"
	if err := os.MkdirAll(l.dir, 0o700); err != nil {
		return failed(doing, err)
	}
	// It may have been there already, open to others
	if err := os.Chmod(l.dir, 0o700); err != nil {
		return failed(doing, err)
	}
	unfinished := l.file + ".tmp"
	// One may be left from when the power went
	if err := os.Remove(unfinished); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return failed(doing, err)
	}
	f, err := os.OpenFile(unfinished, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return failed(doing, err)
	}
	err = write(ctx, f, months)
	if err == nil {
		// Before it gets its name. Otherwise the name could be on the disk
		// before the content is
		err = f.Sync()
	}
	err = errors.Join(err, f.Close())
	if err == nil {
		err = ctx.Err()
	}
	if err == nil {
		err = os.Rename(unfinished, l.file)
	}
	if err != nil {
		_ = os.Remove(unfinished)
		return failed(doing, err)
	}
	return nil
}

func write(ctx context.Context, f io.Writer, months map[photo.Month][]photo.Photo) error {
	w := bufio.NewWriter(f)
	enc := json.NewEncoder(w)
	if err := enc.Encode(head{format}); err != nil {
		return err
	}
	for _, name := range slices.Sorted(maps.Keys(months)) {
		if err := ctx.Err(); err != nil {
			return err
		}
		line := month{name, make([]entry, len(months[name]))}
		for i, p := range months[name] {
			line.Photos[i] = toEntry(p)
		}
		if err := enc.Encode(line); err != nil {
			return err
		}
	}
	if err := enc.Encode(tail{len(months)}); err != nil {
		return err
	}
	return w.Flush()
}

// failure is every error of reading and writing. The errors of files have a
// path in them, and those of JSON a piece of the content, so neither is in
// here.
type failure struct {
	doing, what string
	// is lets errors.Is tell some of them apart.
	is error
}

func (f *failure) Error() string { return "store: " + f.doing + ": " + f.what }
func (f *failure) Unwrap() error { return f.is }

func failed(doing string, err error) error {
	for _, is := range []error{fs.ErrNotExist, context.Canceled, context.DeadlineExceeded} {
		if errors.Is(err, is) {
			return &failure{doing, is.Error(), is}
		}
	}
	if of, ok := errors.AsType[*fs.PathError](err); ok {
		return &failure{doing: doing, what: of.Err.Error()}
	}
	if of, ok := errors.AsType[*os.LinkError](err); ok {
		return &failure{doing: doing, what: of.Err.Error()}
	}
	if errors.Is(err, errFormat) {
		return &failure{doing: doing, what: errFormat.Error()}
	}
	if errors.Is(err, errBroken) || isJSON(err) {
		return &failure{doing: doing, what: errBroken.Error()}
	}
	return &failure{doing: doing, what: fmt.Sprintf("%T", err)}
}

func isJSON(err error) bool {
	_, syntax := errors.AsType[*json.SyntaxError](err)
	_, wrongType := errors.AsType[*json.UnmarshalTypeError](err)
	return syntax || wrongType || errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF)
}
