package server

import (
	"fmt"
	"path"
	"strings"
)

const (
	// longestName is how many bytes of a name are kept. Most systems have
	// room for 255.
	longestName = 200
	// longestEnding is more than the ending of a photo or a video has. What
	// is longer is just a dot in a name.
	longestEnding = 16

	lettersAndDigits = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
	// inQuotes goes between quotes as it is. A percent sign does not: some
	// browsers take what follows it for an escaped byte.
	inQuotes = lettersAndDigits + " !#$&'()+,-.;=@[]^_{}~"
	// unescaped are the attr-char of RFC 5987.
	unescaped = lettersAndDigits + "!#$&+-.^_`|~"
)

// disposition is a Content-Disposition that has the browser save a file under
// its name. The name comes from outside, and nothing in it can end the header
// or the quotes.
func disposition(name string) string {
	name = safeName(name)
	var plain, escaped strings.Builder
	for _, c := range name {
		if strings.ContainsRune(inQuotes, c) {
			plain.WriteRune(c)
		} else {
			plain.WriteByte('_')
		}
	}
	for _, b := range []byte(name) {
		if strings.IndexByte(unescaped, b) >= 0 {
			escaped.WriteByte(b)
		} else {
			fmt.Fprintf(&escaped, "%%%02X", b)
		}
	}
	return `attachment; filename="` + plain.String() + `"; filename*=UTF-8''` + escaped.String()
}

// safeName leaves out of a name what is no part of one.
func safeName(name string) string {
	name = strings.Map(func(c rune) rune {
		switch {
		case c < ' ', c >= 0x7f && c < 0xa0, c == '/', c == '\\',
			// Ends of lines, and marks that turn the direction of the text:
			// with those, an ending can be made to look like another
			c == 0x2028, c == 0x2029, c == 0x061c, c == 0x200e, c == 0x200f, c >= 0x202a && c <= 0x202e, c >= 0x2066 && c <= 0x2069:
			return '_'
		}
		return c
	}, strings.ToValidUTF8(name, "_"))
	if strings.Trim(name, " .") == "" {
		return "photo"
	}
	if len(name) <= longestName {
		return name
	}
	ending := path.Ext(name)
	if len(ending) > longestEnding {
		ending = ""
	}
	// The cut may be in the middle of a letter, which goes as well
	return strings.ToValidUTF8(name[:longestName-len(ending)], "") + ending
}
