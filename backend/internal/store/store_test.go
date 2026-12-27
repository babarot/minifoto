package store_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/babarot/minifoto/backend/internal/photo"
	"github.com/babarot/minifoto/backend/internal/store"
)

type months = map[photo.Month][]photo.Photo

func full() photo.Photo {
	return photo.Photo{
		ID:        "00000001-0000-4000-8000-000000000001",
		Local:     time.Date(2031, 4, 1, 0, 30, 0, 120e6, time.UTC),
		Added:     time.Date(2031, 4, 2, 0, 0, 0, 0, time.UTC),
		Ratio:     1.333,
		Thumbhash: "AA+/",
		Loved:     true,
		Video:     true,
		Length:    1500 * time.Millisecond,
		City:      "Zelbury",
		Located:   true,
		Lat:       -41.25,
		Lon:       -120.5,
	}
}

func plain(n int) photo.Photo {
	return photo.Photo{
		ID:    photo.ID(fmt.Sprintf("%08x-0000-4000-8000-%012x", n, n)),
		Local: time.Date(2031, 3, 1, 0, 0, 0, 0, time.UTC),
		Added: time.Date(2031, 3, 1, 0, 0, 0, 0, time.UTC),
		Ratio: 1,
	}
}

func newList(t *testing.T, dir string) *store.List {
	t.Helper()
	l, err := store.NewList(dir)
	if err != nil {
		t.Fatal(err)
	}
	return l
}

func save(t *testing.T, l *store.List, m months) {
	t.Helper()
	if err := l.Save(t.Context(), m); err != nil {
		t.Fatal(err)
	}
}

func holds(t *testing.T, l *store.List, want months) {
	t.Helper()
	got, err := l.Load()
	if err != nil {
		t.Fatal(err)
	}
	if !maps.EqualFunc(got, want, slices.Equal) {
		t.Errorf("it does not hold what was written: %d months, want %d", len(got), len(want))
	}
}

func file(dir string) string { return filepath.Join(dir, "library", "photos.jsonl") }

func TestADirectoryMustBeGiven(t *testing.T) {
	if _, err := store.NewList(""); err == nil {
		t.Error("a list in no directory")
	}
}

func TestNothingWasWritten(t *testing.T) {
	if _, err := newList(t, t.TempDir()).Load(); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("got %v", err)
	}
}

func TestWhatIsWrittenIsRead(t *testing.T) {
	l := newList(t, filepath.Join(t.TempDir(), "not", "there", "yet"))
	for _, m := range []months{
		{"2031-04": {full(), plain(2)}, "2031-03": {plain(4), plain(3)}},
		{"0001-01": {plain(1)}},
		{},
	} {
		save(t, l, m)
		holds(t, l, m)
	}
}

// TestEveryFieldIsKept changes one field after the other, also those that
// Photo gets later. When it fails for a new one, the format goes up too.
func TestEveryFieldIsKept(t *testing.T) {
	l := newList(t, t.TempDir())
	for i := range reflect.TypeFor[photo.Photo]().NumField() {
		p := full()
		f := reflect.ValueOf(&p).Elem().Field(i)
		switch v := f.Interface().(type) {
		case time.Time:
			f.Set(reflect.ValueOf(v.Add(time.Millisecond)))
		default:
			switch f.Kind() {
			case reflect.String:
				f.SetString(f.String() + "<x")
			case reflect.Bool:
				f.SetBool(!f.Bool())
			case reflect.Float64:
				f.SetFloat(f.Float() / 3)
			case reflect.Int64:
				f.SetInt(f.Int() + int64(time.Millisecond))
			default:
				t.Fatalf("the test does not know how to change field %d", i)
			}
		}
		m := months{"2031-04": {p}}
		save(t, l, m)
		holds(t, l, m)
	}
}

// TestALargeMonth has more in one line than a reader of lines may expect.
func TestALargeMonth(t *testing.T) {
	photos := make([]photo.Photo, 8000)
	for i := range photos {
		photos[i] = full()
		photos[i].ID = plain(i).ID
	}
	dir := t.TempDir()
	l, m := newList(t, dir), months{"2031-04": photos}
	save(t, l, m)
	if st, err := os.Stat(file(dir)); err != nil || st.Size() < 1<<20 {
		t.Fatalf("the month is not large: %v", err)
	}
	holds(t, l, m)
}

func TestOnlyTheOwnerCanRead(t *testing.T) {
	given := t.TempDir()
	if err := os.Chmod(given, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(given, "library"), 0o755); err != nil {
		t.Fatal(err)
	}
	// Left by a server that lost its power
	if err := os.WriteFile(file(given)+".tmp", []byte("half"), 0o644); err != nil {
		t.Fatal(err)
	}
	made := filepath.Join(t.TempDir(), "made")
	for _, dir := range []string{given, made} {
		save(t, newList(t, dir), months{"2031-04": {full()}})
	}
	for path, want := range map[string]fs.FileMode{
		given: 0o755, // It may hold things of others
		made:  0o700, filepath.Dir(file(given)): 0o700, filepath.Dir(file(made)): 0o700,
		file(given): 0o600, file(made): 0o600,
	} {
		st, err := os.Stat(path)
		if err != nil {
			t.Fatal(err)
		}
		if got := st.Mode().Perm(); got != want {
			t.Errorf("%s: %o, want %o", filepath.Base(path), got, want)
		}
	}
	alone(t, given)
}

// alone checks that there is nothing next to the file.
func alone(t *testing.T, dir string) {
	t.Helper()
	found, err := os.ReadDir(filepath.Dir(file(dir)))
	if err != nil {
		t.Fatal(err)
	}
	if len(found) != 1 || found[0].Name() != "photos.jsonl" {
		t.Errorf("found %v", found)
	}
}

func TestAFileCutShortIsOfNoUse(t *testing.T) {
	dir := t.TempDir()
	l := newList(t, dir)
	save(t, l, months{"2031-04": {full()}, "2031-03": {plain(2)}})
	b, err := os.ReadFile(file(dir))
	if err != nil {
		t.Fatal(err)
	}
	// Without its last byte, which ends the last line, it is still whole
	for n := range len(b) - 1 {
		if err := os.WriteFile(file(dir), b[:n], 0o600); err != nil {
			t.Fatal(err)
		}
		if _, err := l.Load(); err == nil {
			t.Fatalf("%d of %d bytes were taken for the list", n, len(b))
		}
	}
}

func TestFilesOfNoUse(t *testing.T) {
	const (
		month = `{"month":"2031-04","photos":[{"id":"x","local":0,"added":0,"ratio":1}]}`
		end   = `{"months":1}`
	)
	for name, tt := range map[string]struct {
		lines []string
		ok    bool
	}{
		"a good one":         {[]string{`{"format":1}`, month, end}, true},
		"another format":     {[]string{`{"format":2}`, month, end}, false},
		"no format":          {[]string{`{}`, month, end}, false},
		"no list":            {[]string{`[]`}, false},
		"no end":             {[]string{`{"format":1}`, month}, false},
		"a month missing":    {[]string{`{"format":1}`, month, `{"months":2}`}, false},
		"more after the end": {[]string{`{"format":1}`, month, end, month}, false},
		"a month twice":      {[]string{`{"format":1}`, month, month, `{"months":2}`}, false},
		"an empty month":     {[]string{`{"format":1}`, `{"month":"2031-04","photos":[]}`, end}, false},
		"no such month":      {[]string{`{"format":1}`, strings.Replace(month, "-04", "-13", 1), end}, false},
		"no ID":              {[]string{`{"format":1}`, strings.Replace(month, `"x"`, `""`, 1), end}, false},
		"no ratio":           {[]string{`{"format":1}`, strings.Replace(month, `"ratio":1`, `"ratio":0`, 1), end}, false},
		"another type":       {[]string{`{"format":1}`, strings.Replace(month, `"x"`, `7`, 1), end}, false},
	} {
		t.Run(name, func(t *testing.T) {
			dir := t.TempDir()
			l := newList(t, dir)
			save(t, l, months{})
			if err := os.WriteFile(file(dir), []byte(strings.Join(tt.lines, "\n")+"\n"), 0o600); err != nil {
				t.Fatal(err)
			}
			_, err := l.Load()
			if (err == nil) != tt.ok || errors.Is(err, fs.ErrNotExist) {
				t.Fatalf("got %v", err)
			}
			tellsNothing(t, err, dir)
			// It does not stand in the way of the next one
			save(t, l, months{"2031-05": {plain(1)}})
			holds(t, l, months{"2031-05": {plain(1)}})
		})
	}
}

// tellsNothing checks an error and all that is inside it: errors of files
// have a path in them, and errors of JSON what was read.
func tellsNothing(t *testing.T, err error, dir string) {
	t.Helper()
	for ; err != nil; err = errors.Unwrap(err) {
		for _, form := range []string{"%v", "%+v", "%#v"} {
			s := fmt.Sprintf(form, err)
			for _, secret := range []string{dir, "photos.jsonl", "2031", "Zelbury"} {
				if strings.Contains(s, secret) {
					t.Errorf("an error tells %q", secret)
				}
			}
		}
	}
}

// during is a context that ends after it was asked a few times.
type during struct {
	context.Context
	left int
}

func (d *during) Err() error {
	if d.left--; d.left < 0 {
		return context.Canceled
	}
	return nil
}

func TestStoppingLeavesTheOldList(t *testing.T) {
	dir := t.TempDir()
	l, old := newList(t, dir), months{"2031-04": {full()}}
	save(t, l, old)
	stopped := 0
	for n := range 20 {
		next := months{"2031-01": {plain(1)}, "2031-02": {plain(2)}, "2031-03": {plain(3)}}
		err := l.Save(&during{t.Context(), n}, next)
		alone(t, dir)
		if err == nil {
			holds(t, l, next)
			break
		}
		if !errors.Is(err, context.Canceled) {
			t.Fatal(err)
		}
		holds(t, l, old)
		stopped++
	}
	if stopped < 4 || stopped == 20 {
		t.Errorf("it was stopped %d times", stopped)
	}
}

func TestAFailureLeavesTheOldList(t *testing.T) {
	dir := t.TempDir()
	l, old := newList(t, dir), months{"2031-04": {full()}}
	save(t, l, old)
	// Something that Save cannot remove stands where it writes
	if err := os.MkdirAll(filepath.Join(file(dir)+".tmp", "x"), 0o700); err != nil {
		t.Fatal(err)
	}
	err := l.Save(t.Context(), months{"2031-05": {plain(1)}})
	if err == nil {
		t.Fatal("it was written")
	}
	tellsNothing(t, err, dir)
	holds(t, l, old)
}

func TestADirectoryThatCannotBeMade(t *testing.T) {
	path := filepath.Join(t.TempDir(), "a-file")
	if err := os.WriteFile(path, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	l := newList(t, path)
	err := l.Save(t.Context(), months{})
	if err == nil {
		t.Fatal("it was written")
	}
	tellsNothing(t, err, path)
	_, err = l.Load()
	if err == nil {
		t.Fatal("it was read")
	}
	tellsNothing(t, err, path)
}

func TestTheFormatIsReadable(t *testing.T) {
	dir := t.TempDir()
	save(t, newList(t, dir), months{"2031-04": {plain(1)}})
	b, err := os.ReadFile(file(dir))
	if err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSpace(string(b)), "\n")
	want := []string{
		`{"format":1}`,
		`{"month":"2031-04","photos":[{"id":"00000001-0000-4000-8000-000000000001","local":1930089600000,"added":1930089600000,"ratio":1}]}`,
		`{"months":1}`,
	}
	if !slices.Equal(lines, want) {
		t.Errorf("got %q", lines)
	}
	for _, line := range lines {
		if !json.Valid([]byte(line)) {
			t.Errorf("not JSON: %s", line)
		}
	}
}
