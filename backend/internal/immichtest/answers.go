package immichtest

import (
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

const (
	// inMonth is how PostgreSQL writes a time without a zone: as many
	// digits of the second as it has, and nothing to say that it is UTC.
	inMonth = "2006-01-02T15:04:05.999999"
	// inSearch is how JavaScript writes one.
	inSearch = "2006-01-02T15:04:05.000Z"
)

var uuid = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`)

func answer(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func fail(w http.ResponseWriter, status int, message string) {
	answer(w, status, map[string]string{"message": message})
}

func unknown(w http.ResponseWriter, what string) {
	fail(w, http.StatusNotImplemented, "immichtest does not know "+what)
}

// only tells whether every argument is one it knows, with a value it knows.
// An argument with no values listed may have any.
func only(q url.Values, known map[string][]string) bool {
	for name, values := range q {
		allowed, ok := known[name]
		if !ok || len(values) != 1 || (len(allowed) > 0 && !slices.Contains(allowed, values[0])) {
			return false
		}
	}
	return true
}

func (f *Immich) version(w http.ResponseWriter, _ *http.Request) {
	answer(w, http.StatusOK, struct {
		Major        int  `json:"major"`
		Minor        int  `json:"minor"`
		Patch        int  `json:"patch"`
		Prerelease   *int `json:"prerelease"`
		FeatureLevel int  `json:"featureLevel"`
	}{4, 0, 1, nil, 1})
}

type bucket struct {
	TimeBucket string `json:"timeBucket"`
	Count      int    `json:"count"`
}

func (f *Immich) buckets(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	if q.Get("visibility") != "timeline" || !only(q, map[string][]string{"visibility": nil, "withCoordinates": {"true", "false"}}) {
		unknown(w, "these arguments")
		return
	}
	found := []bucket{}
	for m, photos := range f.view().months {
		found = append(found, bucket{m, len(photos)})
	}
	slices.SortFunc(found, func(a, b bucket) int { return strings.Compare(b.TimeBucket, a.TimeBucket) })
	answer(w, http.StatusOK, found)
}

// columns are what a month holds: an array for each thing known of a photo.
type columns struct {
	ID               []string   `json:"id"`
	OwnerID          []string   `json:"ownerId"`
	Ratio            []float64  `json:"ratio"`
	IsFavorite       []bool     `json:"isFavorite"`
	Visibility       []string   `json:"visibility"`
	IsTrashed        []bool     `json:"isTrashed"`
	IsImage          []bool     `json:"isImage"`
	Thumbhash        []*string  `json:"thumbhash"`
	CreatedAt        []string   `json:"createdAt"`
	FileCreatedAt    []string   `json:"fileCreatedAt"`
	LocalOffsetHours []float64  `json:"localOffsetHours"`
	Duration         []*int64   `json:"duration"`
	ProjectionType   []*string  `json:"projectionType"`
	LivePhotoVideoID []*string  `json:"livePhotoVideoId"`
	City             []*string  `json:"city"`
	Country          []*string  `json:"country"`
	Latitude         []*float64 `json:"latitude"`
	Longitude        []*float64 `json:"longitude"`
}

// when gives v, or null.
func when[T any](ok bool, v T) *T {
	if !ok {
		return nil
	}
	return &v
}

func (f *Immich) bucket(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	if q.Get("visibility") != "timeline" || q.Get("withCoordinates") != "true" ||
		!only(q, map[string][]string{"visibility": nil, "withCoordinates": nil, "timeBucket": nil}) {
		unknown(w, "these arguments")
		return
	}
	month, err := time.Parse(time.RFC3339, q.Get("timeBucket"))
	if err != nil {
		fail(w, http.StatusBadRequest, "timeBucket is not a time")
		return
	}
	photos := slices.DeleteFunc(slices.Clone(f.view().months[month.UTC().Format(time.DateOnly)]), func(p *Photo) bool { return p.Unread })
	n := len(photos)
	c := columns{
		ID: make([]string, n), OwnerID: make([]string, n), Ratio: make([]float64, n), IsFavorite: make([]bool, n),
		Visibility: make([]string, n), IsTrashed: make([]bool, n), IsImage: make([]bool, n), Thumbhash: make([]*string, n),
		CreatedAt: make([]string, n), FileCreatedAt: make([]string, n), LocalOffsetHours: make([]float64, n),
		Duration: make([]*int64, n), ProjectionType: make([]*string, n), LivePhotoVideoID: make([]*string, n),
		City: make([]*string, n), Country: make([]*string, n), Latitude: make([]*float64, n), Longitude: make([]*float64, n),
	}
	for i, p := range photos {
		c.ID[i], c.OwnerID[i], c.Ratio[i], c.IsFavorite[i] = p.ID, Owner, p.ratio(), p.Favorite
		c.Visibility[i], c.IsImage[i] = "timeline", !p.Video
		c.Thumbhash[i] = when(!p.NoThumbnail, base64.StdEncoding.EncodeToString(p.thumbhash()))
		c.CreatedAt[i], c.FileCreatedAt[i] = p.Added.UTC().Format(inMonth), p.Taken.UTC().Format(inMonth)
		c.LocalOffsetHours[i] = p.Offset.Hours()
		c.Duration[i] = when(p.Length > 0, p.Length.Milliseconds())
		c.City[i], c.Country[i] = when(p.City != "", p.City), when(p.City != "", "Nowhere")
		c.Latitude[i], c.Longitude[i] = when(p.Located, p.Lat), when(p.Located, p.Lon)
	}
	answer(w, http.StatusOK, c)
}

// oldFields are what a search was written with before there was a filter.
var oldFields = []string{
	"albumIds", "checksum", "city", "country", "createdAfter", "createdBefore", "description", "encodedVideoPath", "id",
	"isEncoded", "isFavorite", "isMotion", "isNotInAlbum", "isOffline", "lensModel", "libraryId", "make", "model", "ocr",
	"order", "originalFileName", "originalPath", "page", "personIds", "previewPath", "rating", "state", "tagIds",
	"takenAfter", "takenBefore", "thumbnailPath", "trashedAfter", "trashedBefore", "type", "updatedAfter", "updatedBefore",
	"visibility", "withDeleted",
}

// place is where a page ended: the photo it ended with, and when that was
// taken.
type place struct {
	Field     string `json:"field"`
	Direction string `json:"direction"`
	Value     string `json:"value"`
	ID        string `json:"id"`
}

type item struct {
	ID               string  `json:"id"`
	Type             string  `json:"type"`
	OwnerID          string  `json:"ownerId"`
	OriginalFileName string  `json:"originalFileName"`
	OriginalPath     string  `json:"originalPath"`
	Thumbhash        *string `json:"thumbhash"`
	CreatedAt        string  `json:"createdAt"`
	FileCreatedAt    string  `json:"fileCreatedAt"`
	LocalDateTime    string  `json:"localDateTime"`
	UpdatedAt        string  `json:"updatedAt"`
	IsFavorite       bool    `json:"isFavorite"`
	IsArchived       bool    `json:"isArchived"`
	IsTrashed        bool    `json:"isTrashed"`
	Visibility       string  `json:"visibility"`
}

type page struct {
	Count      int     `json:"count"`
	Items      []item  `json:"items"`
	NextPage   *string `json:"nextPage"`
	NextCursor *string `json:"nextCursor"`
}

// ask is a search it knows: by when a photo was updated, from a place on.
type ask struct {
	since time.Time
	size  int
	from  *place
	at    time.Time
}

// readSearch gives a status other than 200 when it refuses.
func readSearch(r *http.Request) (a ask, status int, why string) {
	var body map[string]json.RawMessage
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		return a, http.StatusBadRequest, "the body is not an object"
	}
	has := func(name string) bool { _, ok := body[name]; return ok }
	if !has("filter") && !has("cursor") && !has("orderBy") {
		return a, http.StatusNotImplemented, "a search without a filter"
	}
	if i := slices.IndexFunc(oldFields, has); i >= 0 {
		return a, http.StatusBadRequest, "Deprecated field " + oldFields[i] + " cannot be combined with filter"
	}
	for name := range body {
		if name != "filter" && name != "size" && name != "cursor" {
			return a, http.StatusNotImplemented, "searching with " + name
		}
	}
	var filter map[string]map[string]string
	if err := json.Unmarshal(body["filter"], &filter); err != nil || len(filter) != 1 || len(filter["updatedAt"]) != 1 {
		return a, http.StatusNotImplemented, "this filter"
	}
	since, ok := filter["updatedAt"]["gte"]
	if !ok {
		return a, http.StatusNotImplemented, "this filter"
	}
	var err error
	if a.since, err = time.Parse(time.RFC3339, since); err != nil {
		return a, http.StatusBadRequest, "expected ISO 8601 datetime string"
	}
	a.size = 250
	if has("size") {
		if err := json.Unmarshal(body["size"], &a.size); err != nil || a.size < 1 || a.size > 1000 {
			return a, http.StatusBadRequest, "size: expected 1 to 1000"
		}
	}
	if has("cursor") {
		if a.from, a.at, ok = readCursor(body["cursor"]); !ok {
			return a, http.StatusBadRequest, "Invalid cursor"
		}
	}
	return a, http.StatusOK, ""
}

func readCursor(raw json.RawMessage) (*place, time.Time, bool) {
	var s string
	if err := json.Unmarshal(raw, &s); err != nil {
		return nil, time.Time{}, false
	}
	b, err := base64.RawURLEncoding.DecodeString(s)
	if err != nil {
		return nil, time.Time{}, false
	}
	var p place
	if err := json.Unmarshal(b, &p); err != nil || p.Field != "fileCreatedAt" || p.Direction != "desc" || !uuid.MatchString(p.ID) {
		return nil, time.Time{}, false
	}
	at, err := time.Parse(time.RFC3339, p.Value)
	return &p, at, err == nil
}

func (f *Immich) search(w http.ResponseWriter, r *http.Request) {
	a, status, why := readSearch(r)
	if status == http.StatusNotImplemented {
		unknown(w, why)
		return
	}
	if status != http.StatusOK {
		fail(w, status, why)
		return
	}
	found := page{Items: []item{}}
	photos := f.view().search
	if a.from != nil {
		i, there := slices.BinarySearchFunc(photos, a, func(p *Photo, a ask) int { return p.searchOrder(a.at, a.from.ID) })
		if there {
			i++
		}
		photos = photos[i:]
	}
	for _, p := range photos {
		if p.Updated.Before(a.since) {
			continue
		}
		if len(found.Items) == a.size {
			last := found.Items[a.size-1]
			b, err := json.Marshal(place{"fileCreatedAt", "desc", last.FileCreatedAt, last.ID})
			if err != nil {
				panic(err)
			}
			next := base64.RawURLEncoding.EncodeToString(b)
			found.NextCursor = &next
			break
		}
		found.Items = append(found.Items, p.item())
	}
	found.Count = len(found.Items)
	answer(w, http.StatusOK, map[string]page{"assets": found})
}

func (p *Photo) item() item {
	i := item{
		ID: p.ID, Type: "IMAGE", OwnerID: Owner, OriginalFileName: p.FileName, OriginalPath: "/made-up/" + p.FileName,
		Thumbhash: when(!p.NoThumbnail, base64.StdEncoding.EncodeToString(p.thumbhash())),
		CreatedAt: p.Added.UTC().Format(inSearch), FileCreatedAt: p.Taken.UTC().Format(inSearch),
		LocalDateTime: p.local().Format(inSearch), UpdatedAt: p.Updated.UTC().Format(inSearch),
		IsFavorite: p.Favorite, IsArchived: p.Archived, IsTrashed: p.Trashed, Visibility: "timeline",
	}
	if p.Video {
		i.Type = "VIDEO"
	}
	if p.Archived {
		i.Visibility = "archive"
	}
	return i
}

func (f *Immich) thumbnail(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	if !only(q, map[string][]string{"size": {"thumbnail", "preview"}, "edited": {"true", "false"}}) {
		unknown(w, "these arguments")
		return
	}
	id := r.PathValue("id")
	p, ok := f.photo(id)
	if !uuid.MatchString(id) || !ok {
		// Not 404: Immich does not tell a photo that is gone from one that
		// the key may not see
		fail(w, http.StatusBadRequest, "Not found or no asset.view access")
		return
	}
	if p.NoThumbnail {
		fail(w, http.StatusNotFound, "Asset media not found")
		return
	}
	size := q.Get("size")
	if size == "" {
		size = "thumbnail"
	}
	b := p.picture(size == "preview", q.Get("edited") == "true")
	h := w.Header()
	h.Set("Content-Type", "image/jpeg")
	h.Set("Content-Disposition", "inline; filename*=UTF-8''"+url.PathEscape(strings.TrimSuffix(p.FileName, ".jpg")+"_"+size+".jpeg"))
	h.Set("Cache-Control", "private, max-age=86400, no-transform, stale-while-revalidate=2592000, stale-if-error=2592000")
	h.Set("Content-Length", strconv.Itoa(len(b)))
	_, _ = w.Write(b)
}
