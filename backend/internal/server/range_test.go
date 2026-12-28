package server

import (
	"net/http"
	"testing"

	"github.com/babarot/minifoto/backend/internal/photo"
)

func TestRanges(t *testing.T) {
	for _, tt := range []struct {
		header http.Header
		want   *photo.Range
	}{
		{http.Header{"Range": {"bytes=0-1"}}, &photo.Range{First: 0, Last: 1}},
		{http.Header{"Range": {"bytes=7-7"}}, &photo.Range{First: 7, Last: 7}},
		{http.Header{"Range": {"bytes=5-"}}, &photo.Range{First: 5, Last: -1}},
		{http.Header{"Range": {"Bytes=5-"}}, &photo.Range{First: 5, Last: -1}},
		{http.Header{"Range": {"bytes=9223372036854775807-"}}, &photo.Range{First: 1<<63 - 1, Last: -1}},
		{nil, nil},
		{http.Header{"Range": {"bytes=0-1"}, "If-Range": {`"made-up"`}}, nil},
		{http.Header{"Range": {"bytes=0-1", "bytes=2-3"}}, nil},
		{http.Header{"Range": {"bytes=0-1,4-5"}}, nil},
		{http.Header{"Range": {"bytes=-5"}}, nil},
		{http.Header{"Range": {"bytes=5-4"}}, nil},
		{http.Header{"Range": {"bytes=-"}}, nil},
		{http.Header{"Range": {"bytes=+1-2"}}, nil},
		{http.Header{"Range": {"bytes= 1-2"}}, nil},
		{http.Header{"Range": {"bytes=0x1-2"}}, nil},
		{http.Header{"Range": {"bytes=1-2\r\nX: y"}}, nil},
		{http.Header{"Range": {"bytes=9223372036854775808-"}}, nil},
		{http.Header{"Range": {"lines=1-2"}}, nil},
		{http.Header{"Range": {""}}, nil},
	} {
		got := rangeOf(tt.header)
		if (got == nil) != (tt.want == nil) || (got != nil && *got != *tt.want) {
			t.Errorf("%q: %v, want %v", tt.header, got, tt.want)
		}
	}
}
