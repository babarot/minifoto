package immich

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"

	"github.com/babarot/minifoto/backend/internal/photo"
)

// unknownType is for a file that nobody can tell the type of.
const unknownType = "application/octet-stream"

var (
	typeShape = regexp.MustCompile(`^(image|video|application)/[a-z0-9.+-]{1,64}$`)
	// The numbers are no longer than what an int64 holds.
	partShape    = regexp.MustCompile(`^bytes ([0-9]{1,18})-([0-9]{1,18})/([0-9]{1,18})$`)
	outsideShape = regexp.MustCompile(`^bytes \*/([0-9]{1,18})$`)
)

func noneOf(doing string) error {
	return &failure{doing: doing, what: "there is none", is: fs.ErrNotExist}
}

// open asks for something of a photo. What is an ID and what is not is told
// here, before it becomes part of a path.
func (c *Client) open(ctx context.Context, doing string, id photo.ID, what string, args url.Values, part string) (*http.Response, error) {
	if !idShape.MatchString(string(id)) {
		return nil, noneOf(doing)
	}
	r, err := c.send(ctx, http.MethodGet, "assets/"+string(id)+what, args, nil, part)
	if err != nil {
		return nil, broken(ctx, doing, err)
	}
	return r, nil
}

// refused is the error for every status but 200.
func refused(doing string, r *http.Response) error {
	switch r.StatusCode {
	case http.StatusOK:
		return nil
	// 400 is for a photo that is gone, or that the key may not see
	case http.StatusNotFound, http.StatusBadRequest:
		return noneOf(doing)
	}
	return fail(doing, fmt.Sprintf("status %d", r.StatusCode))
}

// notAFile is the error for an answer of a type Immich gives to no file, as
// when something in front of it answers with a page. Nobody is to save that
// as their photo.
func notAFile(doing string, r *http.Response) error {
	mediaType, _, _ := strings.Cut(r.Header.Get("Content-Type"), ";")
	switch kind, _, _ := strings.Cut(mediaType, "/"); {
	case kind == "image", kind == "video", mediaType == unknownType, mediaType == "application/mxf":
		return nil
	}
	return fail(doing, "the answer is not a file")
}

// drop ends an answer that is of no use. Read to the end, its connection can
// be used again, but that is not worth reading a whole file for.
func drop(r *http.Response) {
	_, _ = io.Copy(io.Discard, io.LimitReader(r.Body, 4096))
	_ = r.Body.Close()
}

func received(ctx context.Context, r *http.Response) photo.Image {
	return photo.Image{Type: r.Header.Get("Content-Type"), Size: r.ContentLength, Body: &fileBody{ctx, r.Body}}
}

// fileBody hides what the errors of a connection tell: they have the address
// in them.
type fileBody struct {
	ctx  context.Context
	body io.ReadCloser
}

func (b *fileBody) Read(p []byte) (int, error) {
	n, err := b.body.Read(p)
	if err != nil && !errors.Is(err, io.EOF) {
		err = broken(b.ctx, "receive a file", err)
	}
	return n, err
}

func (b *fileBody) Close() error {
	if err := b.body.Close(); err != nil {
		return broken(b.ctx, "receive a file", err)
	}
	return nil
}

// Original gives the file of a photo or a video, of whatever type, with its
// name. When the photo was edited in Immich, it is what came out of that, in
// full size: the file from before does not look like the other pictures. The
// error is fs.ErrNotExist when there is no such photo.
func (c *Client) Original(ctx context.Context, id photo.ID) (photo.Image, error) {
	const doing = "get an original"
	r, err := c.open(ctx, doing, id, "/original", url.Values{"edited": {"true"}}, "")
	if err != nil {
		return photo.Image{}, err
	}
	if err := cmp.Or(refused(doing, r), notAFile(doing, r)); err != nil {
		drop(r)
		return photo.Image{}, err
	}
	img := received(ctx, r)
	img.Name = nameIn(r.Header.Get("Content-Disposition"))
	return img, nil
}

// nameIn reads the name of a file the way Immich writes it, and gives nothing
// when there is none.
func nameIn(disposition string) string {
	_, name, _ := strings.Cut(disposition, "filename*=UTF-8''")
	name, _, _ = strings.Cut(name, ";")
	name, err := url.PathUnescape(name)
	if err != nil {
		return ""
	}
	return name
}

// Video gives a video as Immich made it for browsers, or the file itself as
// long as it did not. With a part, it is that part, or all of it if Immich
// does not go by it. The error is fs.ErrNotExist when there is no such video,
// and a photo.OutsideError when it ends before the part.
func (c *Client) Video(ctx context.Context, id photo.ID, part *photo.Range) (photo.Video, error) {
	const doing = "get a video"
	var ask string
	if part != nil {
		ask = fmt.Sprintf("bytes=%d-", part.First)
		if part.Last >= 0 {
			ask += strconv.FormatInt(part.Last, 10)
		}
	}
	r, err := c.open(ctx, doing, id, "/video/playback", nil, ask)
	if err != nil {
		return photo.Video{}, err
	}
	of := r.Header.Get("Content-Range")
	if part != nil {
		switch r.StatusCode {
		case http.StatusPartialContent:
			if p, ok := partOf(of, r.ContentLength, *part); ok && notAFile(doing, r) == nil {
				return photo.Video{Image: received(ctx, r), Part: &p}, nil
			}
			drop(r)
			return photo.Video{}, fail(doing, "the answer is another part")
		// Immich means 416, and says 404. The header tells it from a video
		// that is not there
		case http.StatusRequestedRangeNotSatisfiable, http.StatusNotFound:
			if m := outsideShape.FindStringSubmatch(of); m != nil {
				drop(r)
				whole, _ := strconv.ParseInt(m[1], 10, 64)
				return photo.Video{}, &failure{doing: doing, what: "a part outside of it", is: &photo.OutsideError{Whole: whole}}
			}
			drop(r)
			return photo.Video{}, noneOf(doing)
		}
	}
	if err := cmp.Or(refused(doing, r), notAFile(doing, r)); err != nil {
		drop(r)
		return photo.Video{}, err
	}
	return photo.Video{Image: received(ctx, r)}, nil
}

// partOf reads a Content-Range, and tells whether it is the part that was
// asked for: a player would put any other in the wrong place.
func partOf(s string, size int64, asked photo.Range) (p photo.Part, ok bool) {
	m := partShape.FindStringSubmatch(s)
	if m == nil {
		return p, false
	}
	var n [3]int64
	for i := range n {
		n[i], _ = strconv.ParseInt(m[i+1], 10, 64)
	}
	first, last, whole := n[0], n[1], n[2]
	ok = first == asked.First && first <= last && last < whole && (asked.Last < 0 || last <= asked.Last) && size == last-first+1
	return photo.Part{First: first, Whole: whole}, ok
}

// Info tells about the file of a photo. Immich says much more, such as who is
// on it and where it was taken, and none of that leaves this function. The
// error is fs.ErrNotExist when there is no such photo.
func (c *Client) Info(ctx context.Context, id photo.ID) (photo.Info, error) {
	const doing = "read about a photo"
	ctx, cancel := context.WithTimeout(ctx, timeLimit)
	defer cancel()
	r, err := c.open(ctx, doing, id, "", nil, "")
	if err != nil {
		return photo.Info{}, err
	}
	defer drop(r)
	if err := refused(doing, r); err != nil {
		return photo.Info{}, err
	}
	var a struct {
		OriginalFileName, OriginalMimeType *string
		// They are null when not known. They are raw to tell that from an
		// Immich that does not have them
		Width, Height json.RawMessage
	}
	if err := json.NewDecoder(r.Body).Decode(&a); err != nil {
		return photo.Info{}, broken(ctx, doing, err)
	}
	if a.OriginalFileName == nil || a.OriginalMimeType == nil || a.Width == nil || a.Height == nil {
		return photo.Info{}, fail(doing, notWhole)
	}
	info := photo.Info{Type: *a.OriginalMimeType, Name: *a.OriginalFileName}
	if !typeShape.MatchString(info.Type) {
		info.Type = unknownType
	}
	for raw, to := range map[*json.RawMessage]*int{&a.Width: &info.Width, &a.Height: &info.Height} {
		if err := json.Unmarshal(*raw, to); err != nil {
			return photo.Info{}, broken(ctx, doing, err)
		}
	}
	return info, nil
}
