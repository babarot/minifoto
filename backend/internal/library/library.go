// Package library holds the list of every photo in memory, by month, and
// works out what the screen reads of it. It reaches neither the network nor
// files.
package library

import (
	"slices"
	"strings"
	"sync"

	"github.com/babarot/minifoto/backend/internal/photo"
)

// Library is the list of every photo. Many can read and change it at once,
// and each reads it as it was at one moment. What it is given and what it
// returns belongs to the caller, who may change it.
type Library struct {
	shape string

	mu sync.RWMutex
	// months are the latest first. A reader takes the slice and lets go of
	// the lock, so neither it nor a month in it is ever changed: a new slice
	// takes its place.
	months []*month
	// marks keep the months that are gone. Beginning at zero again would let
	// in what was read before the month came and went.
	marks map[photo.Month]Mark
}

// month is some photos and what the skeleton says of them. None has no
// photos.
type month struct {
	bone   Bone
	photos []photo.Photo
}

// New makes an empty library. shape names the form in which the server sends
// a month. It is part of every version, so that a browser does not go on
// using a month it keeps in a form that the screen no longer reads.
func New(shape string) *Library {
	return &Library{shape: shape, marks: map[photo.Month]Mark{}}
}

// Mark tells the states of a month apart. It goes up with every change.
type Mark uint64

// Mark is to be taken before a month is read from elsewhere, and given back
// in Load.
func (l *Library) Mark(m photo.Month) Mark {
	l.mu.RLock()
	defer l.mu.RUnlock()
	return l.marks[m]
}

// Load is a month that was read from elsewhere.
type Load struct {
	Month photo.Month
	// Since is what Library.Mark said before the reading began.
	Since Mark
	// Photos are in the order to show them. None takes the month away.
	Photos []photo.Photo
}

// Replace puts the months in at once, so that a photo that moves from one to
// another is never seen in both or in neither. If any of them changed since
// its mark was taken, Replace changes nothing and returns those: they have to
// be read again. So does a month that is there twice.
func (l *Library) Replace(loads []Load) (stale []photo.Month) {
	// Before the lock, because this is what takes long
	built := make([]*month, 0, len(loads))
	for _, load := range loads {
		if len(load.Photos) > 0 {
			built = append(built, l.build(load.Month, slices.Clone(load.Photos)))
		}
	}

	l.mu.Lock()
	defer l.mu.Unlock()
	replaced := map[photo.Month]bool{}
	for _, load := range loads {
		old := replaced[load.Month] || l.marks[load.Month] != load.Since
		if old && !slices.Contains(stale, load.Month) {
			stale = append(stale, load.Month)
		}
		replaced[load.Month] = true
	}
	if len(stale) > 0 {
		return stale
	}
	// The mark goes up also when the content is the same: a month may have
	// changed and changed back, and what was read in between is old
	for m := range replaced {
		l.marks[m]++
	}
	for _, m := range l.months {
		if !replaced[m.bone.Month] {
			built = append(built, m)
		}
	}
	slices.SortFunc(built, func(a, b *month) int { return latestFirst(a.bone.Month, b.bone.Month) })
	l.months = built
	return nil
}

func latestFirst(a, b photo.Month) int { return strings.Compare(string(b), string(a)) }

// now is the list as it is at this moment. It must not be changed.
func (l *Library) now() []*month {
	l.mu.RLock()
	defer l.mu.RUnlock()
	return l.months
}

// Differing are the months that do not have as many photos here as in counts,
// with those that only one of the two has. The latest is first.
func (l *Library) Differing(counts []photo.MonthCount) []photo.Month {
	more := map[photo.Month]int{}
	for _, c := range counts {
		more[c.Month] += c.Count
	}
	for _, m := range l.now() {
		more[m.bone.Month] -= len(m.photos)
	}
	found := []photo.Month{}
	for m, n := range more {
		if n != 0 {
			found = append(found, m)
		}
	}
	slices.SortFunc(found, latestFirst)
	return found
}

// MonthsWith are all the months that hold any of the photos, the latest
// first. A photo that moves can be in two for a while, when the two were read
// one after the other.
func (l *Library) MonthsWith(ids []photo.ID) []photo.Month {
	found, only := []photo.Month{}, Only(ids)
	for _, m := range l.now() {
		if slices.ContainsFunc(m.photos, only.keep) {
			found = append(found, m.bone.Month)
		}
	}
	return found
}

// Photos is everything there is. It copies the whole list, so it is for
// writing it to a file and not for answering a request.
func (l *Library) Photos() map[photo.Month][]photo.Photo {
	all := map[photo.Month][]photo.Photo{}
	for _, m := range l.now() {
		all[m.bone.Month] = slices.Clone(m.photos)
	}
	return all
}
