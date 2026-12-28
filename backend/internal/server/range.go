package server

import (
	"net/http"
	"regexp"
	"strconv"

	"github.com/babarot/minifoto/backend/internal/photo"
)

var rangeShape = regexp.MustCompile(`^(?i:bytes)=([0-9]+)-([0-9]*)$`)

// rangeOf gives the part a browser asks for, or nil to give it all, which is
// always right. That is also for what players do not ask for: more than one
// part, and the last bytes without saying where they begin.
func rangeOf(h http.Header) *photo.Range {
	// It asks for the part only if the file is still the one it has. No
	// answer names the file in a way to tell, so that cannot be so
	if len(h.Values("If-Range")) > 0 || len(h.Values("Range")) != 1 {
		return nil
	}
	m := rangeShape.FindStringSubmatch(h.Get("Range"))
	if m == nil {
		return nil
	}
	first, err := strconv.ParseInt(m[1], 10, 64)
	if err != nil {
		return nil
	}
	part := &photo.Range{First: first, Last: -1}
	if m[2] != "" {
		if part.Last, err = strconv.ParseInt(m[2], 10, 64); err != nil || part.Last < first {
			return nil
		}
	}
	return part
}
