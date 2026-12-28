package immichtest

import (
	// For the made-up video
	_ "embed"
	"fmt"
	"math"
	"net/http"
	"net/url"
	"path"
	"regexp"
	"strconv"
	"strings"
)

// video is six seconds of a white square that crosses a blue field, without
// sound. Nothing in it comes from a recording: ffmpeg drew it from these
// numbers, and writes the same bytes each time.
//
//	ffmpeg -f lavfi -i "color=c=0x3a6ea5:s=320x180:r=10:d=6" \
//	  -vf "drawbox=x='mod(t*50\,300)':y=60:w=40:h=60:color=white:t=fill" \
//	  -an -map_metadata -1 -fflags +bitexact -flags:v +bitexact \
//	  -c:v libvpx -b:v 100k -g 10 made-up.webm
//
// It is VP8, which Chromium and WebKit play on every system without a codec
// that has to be licensed or a chip that knows it.
//
//go:embed made-up.webm
var video string

// Files that no browser shows as a picture: how one begins, and nothing of a
// picture after that.
const (
	heic = "\x00\x00\x00\x18ftypheic\x00\x00\x00\x00mif1heic" + noPicture
	dng  = "II*\x00\x08\x00\x00\x00\x00\x00\x00\x00\x00\x00" + noPicture
	// svg would run a script in the page it is opened as.
	svg = `<svg xmlns="http://www.w3.org/2000/svg"><script>document.title = "it ran"</script></svg>`

	noPicture = "made up, and no picture"
)

// mediaTypes are what Immich takes a file for, by its name alone.
var mediaTypes = map[string]string{
	".dng": "image/dng", ".heic": "image/heic", ".jpeg": "image/jpeg", ".jpg": "image/jpeg", ".svg": "image/svg",
	".avi": "video/avi", ".mov": "video/quicktime", ".mp4": "video/mp4", ".webm": "video/webm",
}

func mediaType(name string) string {
	if t, ok := mediaTypes[strings.ToLower(path.Ext(name))]; ok {
		return t
	}
	return "application/octet-stream"
}

// original gives the file, and its name.
func (p *Photo) original(edited bool) (name, content string) {
	if p.Edited && edited {
		return strings.TrimSuffix(p.FileName, path.Ext(p.FileName)) + ".jpeg", string(p.whole(true))
	}
	if p.File != "" {
		return p.FileName, p.File
	}
	switch strings.ToLower(path.Ext(p.FileName)) {
	case ".jpg", ".jpeg":
		content = string(p.whole(false))
	case ".webm":
		content = video
	case ".heic":
		content = heic
	case ".dng":
		content = dng
	case ".svg":
		content = svg
	default:
		content = noPicture
	}
	return p.FileName, content
}

// whole draws the photo with as many pixels as it has.
func (p *Photo) whole(edited bool) []byte {
	w, h := p.dimensions()
	if p.Edited && !edited {
		w, h = h, w
	}
	return p.draw(int(w), int(h))
}

// escape writes a name as encodeURIComponent does.
func escape(name string) string {
	return strings.NewReplacer("+", "%20", "%21", "!", "%27", "'", "%28", "(", "%29", ")", "%2A", "*").Replace(url.QueryEscape(name))
}

// found gives the photo a request is about, or answers that there is none.
func (f *Immich) found(w http.ResponseWriter, r *http.Request, permission string) (Photo, bool) {
	id := r.PathValue("id")
	p, ok := f.photo(id)
	if !uuid.MatchString(id) || !ok {
		// Not 404: Immich does not tell a photo that is gone from one that
		// the key may not see
		fail(w, http.StatusBadRequest, "Not found or no "+permission+" access")
		return p, false
	}
	return p, true
}

func fileHeader(h http.Header, mediaType string) {
	h.Set("Content-Type", mediaType)
	h.Set("Cache-Control", "private, max-age=86400, no-transform, stale-while-revalidate=2592000, stale-if-error=2592000")
	h.Set("Accept-Ranges", "bytes")
	h.Set("ETag", `W/"made-up"`)
	h.Set("Last-Modified", "Thu, 01 May 2031 12:00:00 GMT")
}

func (f *Immich) original(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	if !only(q, map[string][]string{"edited": {"true", "false"}}) || r.Header.Get("Range") != "" {
		unknown(w, "these arguments")
		return
	}
	p, ok := f.found(w, r, "asset.download")
	if !ok {
		return
	}
	name, content := p.original(q.Get("edited") == "true")
	h := w.Header()
	fileHeader(h, mediaType(name))
	h.Set("Content-Disposition", "inline; filename*=UTF-8''"+escape(name))
	h.Set("Content-Length", strconv.Itoa(len(content)))
	send(w, content)
}

var onePart = regexp.MustCompile(`^bytes=([0-9]+)-([0-9]*)$`)

func (f *Immich) playback(w http.ResponseWriter, r *http.Request) {
	if !only(r.URL.Query(), nil) {
		unknown(w, "these arguments")
		return
	}
	p, ok := f.found(w, r, "asset.view")
	if !ok {
		return
	}
	if !p.Video {
		fail(w, http.StatusNotFound, "Asset not found or asset is not a video")
		return
	}
	name, content := p.original(false)
	h := w.Header()
	fileHeader(h, mediaType(name))
	status, whole := http.StatusOK, len(content)
	if part := r.Header.Get("Range"); part != "" {
		m := onePart.FindStringSubmatch(part)
		if m == nil {
			unknown(w, "this Range")
			return
		}
		from, err := strconv.Atoi(m[1])
		if err != nil {
			from = math.MaxInt
		}
		to, err := strconv.Atoi(m[2])
		if err != nil || to >= whole {
			to = whole - 1
		}
		if from > to {
			// It means 416, but what handles its errors knows only that the
			// file was not sent, and makes a 404 of it. This header stays
			h.Set("Content-Range", fmt.Sprintf("bytes */%d", whole))
			fail(w, http.StatusNotFound, "Not Found")
			return
		}
		h.Set("Content-Range", fmt.Sprintf("bytes %d-%d/%d", from, to, whole))
		status, content = http.StatusPartialContent, content[from:to+1]
	}
	h.Set("Content-Length", strconv.Itoa(len(content)))
	w.WriteHeader(status)
	send(w, content)
}

// send writes in pieces, as a file is read: a string of any size in one go
// would be copied first.
func send(w http.ResponseWriter, content string) {
	for len(content) > 0 {
		n := min(len(content), 64<<10)
		if _, err := w.Write([]byte(content[:n])); err != nil {
			return
		}
		content = content[n:]
	}
}

// asset is a photo by itself. Immich tells far more than minifoto wants to
// know, and some of that is here, so that a test can see it go no further.
func (f *Immich) asset(w http.ResponseWriter, r *http.Request) {
	if !only(r.URL.Query(), nil) {
		unknown(w, "these arguments")
		return
	}
	p, ok := f.found(w, r, "asset.read")
	if !ok {
		return
	}
	type person struct {
		Name string `json:"name"`
	}
	type exif struct {
		City      *string  `json:"city"`
		Latitude  *float64 `json:"latitude"`
		Longitude *float64 `json:"longitude"`
	}
	answer(w, http.StatusOK, struct {
		item
		OriginalMimeType string   `json:"originalMimeType"`
		Width            *int     `json:"width"`
		Height           *int     `json:"height"`
		IsEdited         bool     `json:"isEdited"`
		People           []person `json:"people"`
		ExifInfo         exif     `json:"exifInfo"`
	}{
		p.item(), mediaType(p.FileName), when(p.Width > 0, p.Width), when(p.Height > 0, p.Height), p.Edited,
		[]person{{"Made-up Person"}}, exif{when(p.City != "", p.City), when(p.Located, p.Lat), when(p.Located, p.Lon)},
	})
}
