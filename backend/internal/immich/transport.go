package immich

import (
	"bytes"
	"context"
	"io"
	"net"
	"net/http"
	"net/url"
	"time"

	"github.com/babarot/minifoto/backend/internal/config"
)

// sender sends a request to Immich. The address and the key are inside it,
// so that whoever prints what holds it sees neither. The part is a Range, or
// empty.
type sender func(ctx context.Context, method, path string, args url.Values, body []byte, part string) (*http.Response, error)

// newTransport connects to Immich itself: a proxy would be sent the key.
func newTransport() *http.Transport {
	return &http.Transport{
		Proxy:                 nil,
		DialContext:           (&net.Dialer{Timeout: 10 * time.Second}).DialContext,
		TLSHandshakeTimeout:   10 * time.Second,
		ResponseHeaderTimeout: time.Minute,
		IdleConnTimeout:       90 * time.Second,
		// A screen of thumbnails is asked for at once. With the two that
		// are kept by default, most would connect anew
		MaxIdleConnsPerHost: 32,
		// Immich is next to minifoto, where packing only costs time, and
		// hides how large a picture is
		DisableCompression: true,
	}
}

func newSender(base *url.URL, key config.Secret) sender {
	client := &http.Client{
		Transport: newTransport(),
		// Go would send the key on to wherever the answer points
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	return func(ctx context.Context, method, path string, args url.Values, body []byte, part string) (*http.Response, error) {
		u := base.JoinPath("api", path)
		u.RawQuery = args.Encode()
		var r io.Reader
		if body != nil {
			r = bytes.NewReader(body)
		}
		req, err := http.NewRequestWithContext(ctx, method, u.String(), r)
		if err != nil {
			return nil, err
		}
		req.Header.Set("X-Api-Key", key.Reveal())
		if part != "" {
			req.Header.Set("Range", part)
		}
		if body != nil {
			req.Header.Set("Content-Type", "application/json")
			// Nothing here changes anything, so a request may be sent again
			// when the connection it was sent on turns out to be closed. Go
			// takes this for leave to do so, and does not send it
			req.Header["Idempotency-Key"] = []string{}
		}
		return client.Do(req)
	}
}
