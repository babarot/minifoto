// Package immich reads photos from Immich, and is the only one that knows
// what Immich calls them and how it answers. It was written for version
// 4.0.1. It changes nothing there.
//
// Its errors hold no address, no key and nothing about a photo, so they may
// be logged as they are.
package immich

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/babarot/minifoto/backend/internal/config"
	"github.com/babarot/minifoto/backend/internal/photo"
)

const (
	// timeLimit is for an answer that is read as a whole. A picture has
	// none: it goes on to a browser that may be slow.
	timeLimit = 2 * time.Minute
	// pageSize is the most Immich gives of a search at once.
	pageSize = 1000
	// timeOfDay goes after a day to make the moment Immich wants.
	timeOfDay = "T00:00:00.000Z"
	// gteLayout has milliseconds, which is as fine as Immich tells times.
	gteLayout = "2006-01-02T15:04:05.000Z"
)

var (
	idShape    = regexp.MustCompile(`^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$`)
	monthShape = regexp.MustCompile(`^[0-9]{4}-(0[1-9]|1[0-2])$`)
	// dateShape is of a date in any year, such as 10000-01-01.
	dateShape = regexp.MustCompile(`^[+-]?[0-9]{4,}-[0-9]{2}-[0-9]{2}([T ]|$)`)
)

// Client reads from one Immich.
type Client struct {
	send sender
}

// New makes a client for the Immich at url. It sends key to nobody else.
func New(at string, key config.Secret) (*Client, error) {
	u, err := url.Parse(at)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.User != nil {
		return nil, errors.New("immich: want a URL such as http://localhost:2283")
	}
	if key.Reveal() == "" {
		return nil, errors.New("immich: no API key")
	}
	return &Client{send: newSender(u, key)}, nil
}

// read reads an answer in JSON into v, and gives its header.
func (c *Client) read(ctx context.Context, doing, method, path string, args url.Values, body []byte, v any) (http.Header, error) {
	ctx, cancel := context.WithTimeout(ctx, timeLimit)
	defer cancel()
	r, err := c.send(ctx, method, path, args, body)
	if err != nil {
		return nil, broken(ctx, doing, err)
	}
	defer func() { _ = r.Body.Close() }()
	if r.StatusCode != http.StatusOK {
		return nil, fail(doing, fmt.Sprintf("status %d", r.StatusCode))
	}
	if err := json.NewDecoder(r.Body).Decode(v); err != nil {
		return nil, broken(ctx, doing, err)
	}
	// The connection can be used again only when its answer was read to
	// the end
	_, _ = io.Copy(io.Discard, io.LimitReader(r.Body, 4096))
	return r.Header, nil
}

// server is what Immich says of itself.
type server struct {
	Major, Minor, Patch *int
	Prerelease          *int
}

func (c *Client) server(ctx context.Context, doing string) (server, http.Header, error) {
	var s server
	h, err := c.read(ctx, doing, http.MethodGet, "server/version", nil, nil, &s)
	if err == nil && (s.Major == nil || s.Minor == nil || s.Patch == nil) {
		err = fail(doing, notWhole)
	}
	return s, h, err
}

// Now is what the clock of Immich says, to the second. Look for changes from
// its times on, not from those of this machine: the two may differ.
func (c *Client) Now(ctx context.Context) (time.Time, error) {
	const doing = "read the clock"
	_, h, err := c.server(ctx, doing)
	if err != nil {
		return time.Time{}, err
	}
	now, err := http.ParseTime(h.Get("Date"))
	if err != nil {
		return time.Time{}, fail(doing, "the answer has no date")
	}
	return now.UTC(), nil
}

// Version is the version of Immich, such as "4.0.1".
func (c *Client) Version(ctx context.Context) (string, error) {
	s, _, err := c.server(ctx, "read the version")
	if err != nil {
		return "", err
	}
	v := fmt.Sprintf("%d.%d.%d", *s.Major, *s.Minor, *s.Patch)
	if s.Prerelease != nil {
		v += fmt.Sprintf("-rc.%d", *s.Prerelease)
	}
	return v, nil
}

// Months are the months that have photos, the latest first, with how many
// each has. A photo whose file Immich has not read yet is counted, though
// Month does not give it.
func (c *Client) Months(ctx context.Context) ([]photo.MonthCount, error) {
	const doing = "list the months"
	var buckets []struct {
		TimeBucket string
		Count      int
	}
	args := url.Values{"visibility": {"timeline"}}
	if _, err := c.read(ctx, doing, http.MethodGet, "timeline/buckets", args, nil, &buckets); err != nil {
		return nil, err
	}
	if buckets == nil {
		return nil, fail(doing, notWhole)
	}
	counts := make([]photo.MonthCount, len(buckets))
	for i, b := range buckets {
		day, what := parse(time.DateOnly, b.TimeBucket)
		if what != "" {
			return nil, fail(doing, what)
		}
		if day.Day() != 1 || b.Count < 1 {
			return nil, fail(doing, notWhole)
		}
		counts[i] = photo.MonthCount{Month: monthOf(day), Count: b.Count}
	}
	return counts, nil
}

// columns are what a month holds: an array for each thing known of a photo,
// with the photos in the same order in all of them.
type columns struct {
	ID               []photo.ID
	Ratio            []float64
	IsFavorite       []bool
	IsImage          []bool
	Thumbhash        []*string
	CreatedAt        []string
	FileCreatedAt    []string
	LocalOffsetHours []float64
	Duration         []*int64
	City             []*string
	Latitude         []*float64
	Longitude        []*float64
}

// whole tells whether every column is there, with something for each photo.
func (c *columns) whole() bool {
	n := len(c.ID)
	return c.ID != nil && has(c.Ratio, n) && has(c.IsFavorite, n) && has(c.IsImage, n) && has(c.Thumbhash, n) &&
		has(c.CreatedAt, n) && has(c.FileCreatedAt, n) && has(c.LocalOffsetHours, n) && has(c.Duration, n) &&
		has(c.City, n) && has(c.Latitude, n) && has(c.Longitude, n)
}

func has[T any](column []T, n int) bool { return column != nil && len(column) == n }

// Month is what is in a month, in the order of Immich: the latest day by the
// clock on the wall first, and in a day the latest photo first.
func (c *Client) Month(ctx context.Context, m photo.Month) ([]photo.Photo, error) {
	const doing = "read a month"
	if !monthShape.MatchString(string(m)) || strings.HasPrefix(string(m), "0000") {
		return nil, fail(doing, "a month that is none")
	}
	args := url.Values{"visibility": {"timeline"}, "withCoordinates": {"true"}, "timeBucket": {string(m) + "-01" + timeOfDay}}
	var cols columns
	if _, err := c.read(ctx, doing, http.MethodGet, "timeline/bucket", args, nil, &cols); err != nil {
		return nil, err
	}
	if !cols.whole() {
		return nil, fail(doing, notWhole)
	}
	photos := make([]photo.Photo, len(cols.ID))
	for i := range photos {
		p, what := cols.photo(i)
		if what != "" {
			return nil, fail(doing, what)
		}
		photos[i] = p
	}
	return photos, nil
}

// photo makes a photo of what the columns have at i, or says what is wrong.
func (c *columns) photo(i int) (p photo.Photo, what string) {
	if !idShape.MatchString(string(c.ID[i])) {
		return p, "an ID that is none"
	}
	// These two are in UTC and do not say so
	const layout = "2006-01-02T15:04:05"
	taken, what := parse(layout, c.FileCreatedAt[i])
	if what != "" {
		return p, what
	}
	added, what := parse(layout, c.CreatedAt[i])
	if what != "" {
		return p, what
	}
	// An offset is a fraction of an hour, which may be off by a hair
	local := taken.Add(time.Duration(math.Round(c.LocalOffsetHours[i]*3600)) * time.Second)
	if !inRange(local) {
		return p, outOfRange
	}
	p = photo.Photo{
		ID:    c.ID[i],
		Local: local,
		Added: added,
		// Three digits are left of it, which are all zero for a photo
		// as narrow as a thread
		Ratio:     max(c.Ratio[i], 0.001),
		Thumbhash: orZero(c.Thumbhash[i]),
		Loved:     c.IsFavorite[i],
		Video:     !c.IsImage[i],
		City:      orZero(c.City[i]),
	}
	if p.Video {
		// A picture that moves has a duration too
		p.Length = time.Duration(orZero(c.Duration[i])) * time.Millisecond
	}
	if c.Latitude[i] != nil && c.Longitude[i] != nil {
		p.Located, p.Lat, p.Lon = true, *c.Latitude[i], *c.Longitude[i]
	}
	return p, ""
}

func orZero[T any](v *T) T {
	if v == nil {
		var zero T
		return zero
	}
	return *v
}

// parse reads a time of Immich, in whole milliseconds, or says what is wrong
// with it.
func parse(layout, s string) (t time.Time, what string) {
	t, err := time.Parse(layout, s)
	switch {
	case err == nil && inRange(t):
		return t.UTC().Truncate(time.Millisecond), ""
	case err == nil, dateShape.MatchString(s):
		return time.Time{}, outOfRange
	}
	return time.Time{}, notADate
}

// inRange tells whether the year has the four digits a photo.Month has room
// for.
func inRange(t time.Time) bool { return t.Year() >= 1 && t.Year() <= 9999 }

func monthOf(t time.Time) photo.Month { return photo.Month(t.Format("2006-01")) }

type (
	searchBody struct {
		Filter searchFilter `json:"filter"`
		Size   int          `json:"size"`
		Cursor string       `json:"cursor,omitempty"`
	}
	searchFilter struct {
		UpdatedAt searchSince `json:"updatedAt"`
	}
	searchSince struct {
		GTE string `json:"gte"`
	}
	searchAnswer struct {
		Assets struct {
			Items []struct {
				ID                       photo.ID
				UpdatedAt, LocalDateTime string
			}
			// NextCursor is null on the last page. It is raw to tell that
			// from an Immich that does not have it
			NextCursor json.RawMessage
		}
	}
)

// Changes are the photos that changed at since or later, by the clock of
// Immich. Photos in the trash and in the archive are among them, with the month
// of their date as if they were still in the library. A photo that was deleted
// for good is not among them.
//
// They come in pages, by when they were taken. A photo whose date changes
// meanwhile can be missed, so since has to go back further than the time the
// last search took.
func (c *Client) Changes(ctx context.Context, since time.Time) ([]photo.Change, error) {
	const doing = "look for changes"
	// None of the older ways to search may be mixed in: Immich refuses that
	ask := searchBody{Size: pageSize, Filter: searchFilter{searchSince{since.UTC().Format(gteLayout)}}}
	changes := []photo.Change{}
	for {
		body, err := json.Marshal(ask)
		if err != nil {
			return nil, fail(doing, "the search could not be written")
		}
		var got searchAnswer
		if _, err := c.read(ctx, doing, http.MethodPost, "search/metadata", nil, body, &got); err != nil {
			return nil, err
		}
		if got.Assets.Items == nil || got.Assets.NextCursor == nil {
			return nil, fail(doing, notWhole)
		}
		for _, a := range got.Assets.Items {
			if !idShape.MatchString(string(a.ID)) {
				return nil, fail(doing, "an ID that is none")
			}
			updated, what := parse(time.RFC3339, a.UpdatedAt)
			if what != "" {
				return nil, fail(doing, what)
			}
			local, what := parse(time.RFC3339, a.LocalDateTime)
			if what != "" {
				return nil, fail(doing, what)
			}
			changes = append(changes, photo.Change{ID: a.ID, Updated: updated, Month: monthOf(local)})
		}
		var next *string
		if err := json.Unmarshal(got.Assets.NextCursor, &next); err != nil {
			return nil, broken(ctx, doing, err)
		}
		if next == nil {
			return changes, nil
		}
		if *next == "" || *next == ask.Cursor || len(got.Assets.Items) == 0 {
			return nil, fail(doing, "the pages do not end")
		}
		ask.Cursor = *next
	}
}

// Thumbnail gives the small picture of a photo. The error is fs.ErrNotExist
// when there is no such photo, or no picture of it yet.
func (c *Client) Thumbnail(ctx context.Context, id photo.ID) (photo.Image, error) {
	return c.picture(ctx, id, "thumbnail")
}

// Preview gives the large picture of a photo, as Thumbnail does the small
// one.
func (c *Client) Preview(ctx context.Context, id photo.ID) (photo.Image, error) {
	return c.picture(ctx, id, "preview")
}

func (c *Client) picture(ctx context.Context, id photo.ID, size string) (photo.Image, error) {
	const doing = "get a picture"
	none := &failure{doing: doing, what: "there is none", is: fs.ErrNotExist}
	if !idShape.MatchString(string(id)) {
		return photo.Image{}, none
	}
	// Without edited, the picture is the one from before the photo was cut
	// or turned in Immich, and does not fit its own ratio
	args := url.Values{"size": {size}, "edited": {"true"}}
	r, err := c.send(ctx, http.MethodGet, "assets/"+string(id)+"/thumbnail", args, nil)
	if err != nil {
		return photo.Image{}, broken(ctx, doing, err)
	}
	mediaType := r.Header.Get("Content-Type")
	switch {
	// 400 is for a photo that is gone, or that the key may not see
	case r.StatusCode == http.StatusNotFound, r.StatusCode == http.StatusBadRequest:
		err = none
	case r.StatusCode != http.StatusOK:
		err = fail(doing, fmt.Sprintf("status %d", r.StatusCode))
	case !strings.HasPrefix(mediaType, "image/"):
		err = fail(doing, "the answer is not a picture")
	}
	if err != nil {
		_, _ = io.Copy(io.Discard, io.LimitReader(r.Body, 4096))
		_ = r.Body.Close()
		return photo.Image{}, err
	}
	return photo.Image{Type: mediaType, Size: r.ContentLength, Body: &pictureBody{ctx, r.Body}}, nil
}

// pictureBody hides what the errors of a connection tell: they have the
// address in them.
type pictureBody struct {
	ctx  context.Context
	body io.ReadCloser
}

func (b *pictureBody) Read(p []byte) (int, error) {
	n, err := b.body.Read(p)
	if err != nil && !errors.Is(err, io.EOF) {
		err = broken(b.ctx, "receive a picture", err)
	}
	return n, err
}

func (b *pictureBody) Close() error {
	if err := b.body.Close(); err != nil {
		return broken(b.ctx, "receive a picture", err)
	}
	return nil
}
