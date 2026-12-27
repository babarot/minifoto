package main

import (
	"bufio"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestRefuses(t *testing.T) {
	for name, line := range map[string]string{
		"no name":                 "\n",
		"a name it does not know": "everything\n",
		"another way to write it": "Ordinary\n",
		"a space":                 " ordinary\n",
		"an address":              "http://127.0.0.1:2283\n",
		"a directory":             "/made/up\n",
		"more than a name":        "ordinary http://127.0.0.1:2283\n",
		"a line without an end":   strings.Repeat("x", 1000),
	} {
		var stdout strings.Builder
		err := run(slog.New(slog.DiscardHandler), strings.NewReader(line), &stdout)
		if err == nil || stdout.Len() > 0 {
			t.Errorf("%s: %v, and %q", name, err, &stdout)
			continue
		}
		if text := strings.TrimSpace(line); len(text) > 8 && strings.Contains(err.Error(), text) {
			t.Errorf("%s: it repeats what it was given: %v", name, err)
		}
	}
}

func TestEndsWithoutAName(t *testing.T) {
	for _, before := range []string{"", "ordinary"} {
		var stdout strings.Builder
		if err := run(slog.New(slog.DiscardHandler), strings.NewReader(before), &stdout); err != nil || stdout.Len() > 0 {
			t.Errorf("after %q: %v, and %q", before, err, &stdout)
		}
	}
}

func TestServesTheSetItIsTold(t *testing.T) {
	for name, photos := range map[string]int{"empty": 0, "ordinary": 420, "plain": 420} {
		t.Run(name, func(t *testing.T) {
			stdin, tell := io.Pipe()
			said, stdout := io.Pipe()
			done := make(chan error, 1)
			go func() { done <- run(slog.New(slog.DiscardHandler), stdin, stdout) }()
			if _, err := io.WriteString(tell, name+"\n"); err != nil {
				t.Fatal(err)
			}
			line, err := bufio.NewReader(said).ReadString('\n')
			if err != nil {
				t.Fatal(err)
			}
			var at struct{ URL string }
			if err := json.Unmarshal([]byte(line), &at); err != nil {
				t.Fatal(err)
			}
			if got := count(t, at.URL); got != photos {
				t.Errorf("%d photos, want %d", got, photos)
			}
			http.DefaultClient.CloseIdleConnections()
			_ = tell.Close()
			select {
			case err := <-done:
				if err != nil {
					t.Error(err)
				}
			case <-time.After(20 * time.Second):
				t.Error("it goes on after its standard input ended")
			}
		})
	}
}

// count waits until the list was read, and gives the number of photos.
func count(t *testing.T, at string) int {
	t.Helper()
	for end := time.Now().Add(20 * time.Second); time.Now().Before(end); time.Sleep(5 * time.Millisecond) {
		r, err := http.Get(at + "api/view/library")
		if err != nil {
			t.Fatal(err)
		}
		var s struct {
			Ready  bool
			Months []struct{ Ratios []byte }
		}
		err = json.NewDecoder(r.Body).Decode(&s)
		_ = r.Body.Close()
		if err != nil {
			t.Fatal(err)
		}
		if s.Ready {
			n := 0
			for _, m := range s.Months {
				n += len(m.Ratios)
			}
			return n
		}
	}
	t.Fatal("the list is not read")
	return 0
}
