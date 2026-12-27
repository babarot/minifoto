package library

import (
	"slices"
	"strconv"
	"strings"

	"github.com/babarot/minifoto/backend/internal/photo"
)

// recentCount is how many of the recently added there are. The first import
// adds everything in the same month, so splitting by month keeps nothing
// small.
const recentCount = 1000

// View chooses photos. The zero View chooses none. A View does not change,
// and can be used by many at once.
type View struct {
	all    bool
	recent bool
	// keep is asked for each photo when neither of the above is set.
	keep func(photo.Photo) bool
}

// ParseView reads the name of a view:
//
//	library                         everything
//	loved                           what is loved
//	video                           the videos
//	recent                          the last 1000 that were added, the latest first
//	place:<city>                    what was taken in a city, by its name in photo.Photo
//	area:<west,south,east,north>    what was taken between these degrees
//
// The recently added are in the month they were added, in UTC, and the others
// in the month of the library. An area does not cross the 180th meridian. Its
// west and south are part of it, and its east and north are not, so that no
// photo is in two areas side by side; at the edge of the world they are.
func ParseView(name string) (View, bool) {
	switch name {
	case "library":
		return View{all: true}, true
	case "loved":
		return View{keep: func(p photo.Photo) bool { return p.Loved }}, true
	case "video":
		return View{keep: func(p photo.Photo) bool { return p.Video }}, true
	case "recent":
		return View{recent: true}, true
	}
	if city, ok := strings.CutPrefix(name, "place:"); ok && city != "" {
		return View{keep: func(p photo.Photo) bool { return p.City == city }}, true
	}
	if area, ok := strings.CutPrefix(name, "area:"); ok {
		return parseArea(area)
	}
	return View{}, false
}

func parseArea(area string) (View, bool) {
	var at []float64
	for text := range strings.SplitSeq(area, ",") {
		n, err := strconv.ParseFloat(text, 64)
		if err != nil {
			return View{}, false
		}
		at = append(at, n)
	}
	if len(at) != 4 {
		return View{}, false
	}
	west, south, east, north := at[0], at[1], at[2], at[3]
	// Written so that NaN, which is not less than anything, is refused
	if !(-180 <= west && west < east && east <= 180 && -90 <= south && south < north && north <= 90) {
		return View{}, false
	}
	return View{keep: func(p photo.Photo) bool {
		return p.Located &&
			west <= p.Lon && (p.Lon < east || east == 180) &&
			south <= p.Lat && (p.Lat < north || north == 90)
	}}, true
}

// Only chooses the photos with these IDs, in the order of the library. An ID
// that is not in the library is passed over.
func Only(ids []photo.ID) View {
	wanted := make(map[photo.ID]bool, len(ids))
	for _, id := range ids {
		wanted[id] = true
	}
	return View{keep: func(p photo.Photo) bool { return wanted[p.ID] }}
}

// choose is what a view has of months. It does not change them.
func (l *Library) choose(v View, months []*month) []*month {
	switch {
	case v.all:
		return months
	case v.recent:
		return l.byAdded(lastAdded(months))
	case v.keep == nil:
		return nil
	}
	var chosen []*month
	for _, m := range months {
		var photos []photo.Photo
		for i := range m.photos {
			if v.keep(m.photos[i]) {
				photos = append(photos, m.photos[i])
			}
		}
		if len(photos) > 0 {
			chosen = append(chosen, l.build(m.bone.Month, photos))
		}
	}
	return chosen
}

// lastAdded are the recentCount photos that were added last, the latest
// first. Those added at the same moment stay in the order of the library.
func lastAdded(months []*month) []photo.Photo {
	var found []*photo.Photo
	var last *photo.Photo // Of the recentCount best so far, if there are as many
	cut := func() {
		slices.SortStableFunc(found, func(a, b *photo.Photo) int { return b.Added.Compare(a.Added) })
		if len(found) >= recentCount {
			found = found[:recentCount]
			last = found[recentCount-1]
		}
	}
	for _, m := range months {
		for i := range m.photos {
			p := &m.photos[i]
			if last != nil && !p.Added.After(last.Added) {
				continue
			}
			// Sorting now and then is much less work than sorting everything
			if found = append(found, p); len(found) == 4*recentCount {
				cut()
			}
		}
	}
	cut()
	photos := make([]photo.Photo, len(found))
	for i, p := range found {
		photos[i] = *p
	}
	return photos
}

// byAdded splits photos in the order they were added by the month of that.
func (l *Library) byAdded(photos []photo.Photo) []*month {
	name := func(p photo.Photo) photo.Month { return photo.Month(p.Added.UTC().Format("2006-01")) }
	var months []*month
	for len(photos) > 0 {
		first := name(photos[0])
		n := slices.IndexFunc(photos, func(p photo.Photo) bool { return name(p) != first })
		if n < 0 {
			n = len(photos)
		}
		m := l.build(first, photos[:n:n])
		m.bone.Days = []Day{}
		months = append(months, m)
		photos = photos[n:]
	}
	return months
}
