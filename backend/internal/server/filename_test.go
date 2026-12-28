package server

import (
	"mime"
	"strings"
	"testing"
	"unicode/utf8"
)

func TestNamesOfDownloads(t *testing.T) {
	long := strings.Repeat("\u5199", 100)
	for _, tt := range []struct{ name, plain, whole string }{
		{"made-up.jpg", "made-up.jpg", "made-up.jpg"},
		{"two words (1).jpg", "two words (1).jpg", "two words (1).jpg"},
		{`a "b"; filename=c.jpg`, "a _b_; filename=c.jpg", `a "b"; filename=c.jpg`},
		{"a%22b%0d.jpg", "a_22b_0d.jpg", "a%22b%0d.jpg"},
		{"a\r\nSet-Cookie: b\x00\x7f.jpg", "a__Set-Cookie_ b__.jpg", "a__Set-Cookie: b__.jpg"},
		{`../..\a.jpg`, ".._.._a.jpg", ".._.._a.jpg"},
		{"\u5199\u771f \u4e00.heic", "__ _.heic", "\u5199\u771f \u4e00.heic"},
		// It would be shown as annexe.jpg
		{"ann\u202egpj.exe", "ann_gpj.exe", "ann_gpj.exe"},
		{"a\xff\xfeb.jpg", "a_b.jpg", "a_b.jpg"},
		{"", "photo", "photo"},
		{" .. ", "photo", "photo"},
		{long + ".jpeg", strings.Repeat("_", 65) + ".jpeg", long[:195] + ".jpeg"},
		// The cut is in the middle of a letter
		{"ab" + long + ".jpeg", "ab" + strings.Repeat("_", 64) + ".jpeg", "ab" + long[:192] + ".jpeg"},
		{"a." + long, "a." + strings.Repeat("_", 66), "a." + long[:198]},
	} {
		got := disposition(tt.name)
		if want := `attachment; filename="` + tt.plain + `"; filename*=UTF-8''`; !strings.HasPrefix(got, want) {
			t.Errorf("%q: %s, want it to begin with %s", tt.name, got, want)
		}
		// The parser of Go prefers the one that is escaped, as browsers do
		kind, params, err := mime.ParseMediaType(got)
		if err != nil || kind != "attachment" || params["filename"] != tt.whole {
			t.Errorf("%q: %s with %q, %v, want %q", tt.name, kind, params, err, tt.whole)
		}
	}
}

func FuzzNamesOfDownloads(f *testing.F) {
	for _, name := range []string{"a.jpg", "a\r\nb", `"`, "\xff", "\u5199.jpg", strings.Repeat("a", 300)} {
		f.Add(name)
	}
	f.Fuzz(func(t *testing.T, name string) {
		got := disposition(name)
		for _, c := range []byte(got) {
			if c < ' ' || c > '~' {
				t.Fatalf("%q: %q in %q", name, c, got)
			}
		}
		if strings.Count(got, `"`) != 2 {
			t.Fatalf("%q: quotes in %q", name, got)
		}
		_, params, err := mime.ParseMediaType(got)
		if n := params["filename"]; err != nil || n == "" || len(n) > 200 || !utf8.ValidString(n) || strings.ContainsAny(n, `/\`) {
			t.Fatalf("%q: %q, %v", name, n, err)
		}
	})
}
