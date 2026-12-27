// Package config reads the settings and the secrets of minifoto from the
// directory it is given. It knows no default place: a server started for
// development or a test must never find the files of the real one by itself.
package config

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net/netip"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

// Config is what a server runs with.
type Config struct {
	// Listen is the address and port to listen on.
	Listen string
	// ImmichURL is where Immich answers, without a trailing slash.
	ImmichURL string
	// Token is the first part of every path. Knowing it is what lets a
	// browser in.
	Token Secret
	// ImmichKey is the API key for Immich. It is sent to Immich and nowhere
	// else.
	ImmichKey Secret
	// ThumbnailVersion is in the URL of every thumbnail, which browsers keep
	// for a year. Raise it by one after Immich has made all thumbnails again,
	// so that they are asked for anew. Raised any earlier, browsers keep old
	// ones under the new URLs. Set back to a number from before, it brings
	// back the thumbnails of that time.
	ThumbnailVersion int
}

type file struct {
	Listen           string `json:"listen"`
	ImmichURL        string `json:"immich_url"`
	ThumbnailVersion int    `json:"thumbnail_version"`
}

// maxThumbnailVersion has room for a date such as 20310401.
const maxThumbnailVersion = 999_999_999

// tokenShape asks for at least 128 bits, written in letters and digits
// that need no escaping in a path.
var tokenShape = regexp.MustCompile(`^[A-Za-z0-9_-]{22,}$`)

// Load reads config.json, url-token and immich-api-key from dir.
func Load(dir string) (Config, error) {
	b, err := os.ReadFile(filepath.Join(dir, "config.json"))
	if err != nil {
		return Config{}, err
	}
	var f file
	dec := json.NewDecoder(strings.NewReader(string(b)))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&f); err != nil {
		return Config{}, fmt.Errorf("config.json: %w", err)
	}
	token, err := secret(dir, "url-token")
	if err != nil {
		return Config{}, err
	}
	key, err := secret(dir, "immich-api-key")
	if err != nil {
		return Config{}, err
	}
	c := Config{
		Listen:           f.Listen,
		ImmichURL:        strings.TrimRight(f.ImmichURL, "/"),
		Token:            NewSecret(token),
		ImmichKey:        NewSecret(key),
		ThumbnailVersion: f.ThumbnailVersion,
	}
	return c, c.Check()
}

// Check refuses settings that would let others in, or that do not tell how to
// reach Immich. It is apart from Load so that a server given its settings in
// another way is held to them too.
func (c Config) Check() error {
	if err := checkListen(c.Listen); err != nil {
		return fmt.Errorf("listen: %w", err)
	}
	if !tokenShape.MatchString(c.Token.Reveal()) {
		return errors.New("url-token: want 22 or more letters, digits, - or _")
	}
	u, err := url.Parse(c.ImmichURL)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.User != nil {
		return errors.New("immich_url: want a URL such as http://localhost:2283")
	}
	if c.ImmichKey.Reveal() == "" {
		return errors.New("immich-api-key: empty")
	}
	if c.ThumbnailVersion < 0 || c.ThumbnailVersion > maxThumbnailVersion {
		return fmt.Errorf("thumbnail_version: want a whole number from 0 to %d", maxThumbnailVersion)
	}
	return nil
}

// checkListen refuses to listen on every address of the machine: the
// server speaks plain HTTP, and is for one network only.
func checkListen(s string) error {
	a, err := netip.ParseAddrPort(s)
	if err != nil {
		return errors.New("want an address and a port, such as 127.0.0.1:8030")
	}
	// ::ffff:0.0.0.0 and ::%en0 are every address as well
	if a.Addr().WithZone("").Unmap().IsUnspecified() {
		return errors.New("name one address, not all of them")
	}
	return nil
}

// secret reads a file that only its owner may read. The errors never hold
// what is in it.
func secret(dir, name string) (string, error) {
	path := filepath.Join(dir, name)
	st, err := os.Stat(path)
	if err != nil {
		return "", err
	}
	if st.Mode().Perm()&0o077 != 0 {
		return "", &fs.PathError{Op: "read", Path: path, Err: errors.New("others can read it; run chmod 600")}
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return "", err
	}
	s := strings.TrimSpace(string(b))
	if s == "" {
		return "", fmt.Errorf("%s: empty", name)
	}
	return s, nil
}
