package server

import (
	"bytes"
	"compress/gzip"
	"io/fs"
	"net/http"
	"path"
	"strconv"
	"strings"
)

// compress makes b smaller, for a browser that takesGzip.
func compress(b []byte) []byte {
	var buf bytes.Buffer
	z := gzip.NewWriter(&buf)
	// Writing to a Buffer does not fail
	_, _ = z.Write(b)
	_ = z.Close()
	return buf.Bytes()
}

// takesGzip tells whether the browser asks for gzip. One that takes anything
// (*) is not asking for it: an answer as it is suits everyone.
func takesGzip(r *http.Request) bool {
	for _, header := range r.Header.Values("Accept-Encoding") {
		for one := range strings.SplitSeq(header, ",") {
			name, rest, _ := strings.Cut(one, ";")
			if !strings.EqualFold(strings.TrimSpace(name), "gzip") {
				continue
			}
			_, q, weighed := strings.Cut(rest, "=")
			if !weighed {
				return true
			}
			n, err := strconv.ParseFloat(strings.TrimSpace(q), 64)
			return err == nil && n > 0
		}
	}
	return false
}

// compressAssets gives the scripts and styles among the built files,
// compressed, by their names in ui. It is done once, when the server starts,
// and not for every request.
func compressAssets(ui fs.FS) (map[string][]byte, error) {
	found := map[string][]byte{}
	err := fs.WalkDir(ui, "assets", func(name string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		// The type of an answer is told from the name, or else from the
		// content, which would be that of the compressed file
		if ext := path.Ext(name); ext != ".js" && ext != ".css" {
			return nil
		}
		b, err := fs.ReadFile(ui, name)
		if err != nil {
			return err
		}
		found[name] = compress(b)
		return nil
	})
	return found, err
}
