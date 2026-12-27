package version

import (
	"regexp"
	"runtime/debug"
	"testing"
)

func TestFormat(t *testing.T) {
	const commit = "0123456789abcdef0123456789abcdef01234567"
	for _, tt := range []struct {
		name     string
		settings []debug.BuildSetting
		want     string
	}{
		{"no commit", nil, "1.2.3"},
		{"a commit", []debug.BuildSetting{{Key: "vcs.revision", Value: commit}, {Key: "vcs.modified", Value: "false"}}, "1.2.3 (0123456)"},
		{"changed since", []debug.BuildSetting{{Key: "vcs.revision", Value: commit}, {Key: "vcs.modified", Value: "true"}}, "1.2.3 (0123456-dirty)"},
		{"a short commit", []debug.BuildSetting{{Key: "vcs.revision", Value: "0123"}}, "1.2.3 (0123)"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			if got := format("1.2.3", tt.settings); got != tt.want {
				t.Errorf("got %q, want %q", got, tt.want)
			}
		})
	}
}

// TestVersionIsPlain keeps the form tagpr finds and raises.
func TestVersionIsPlain(t *testing.T) {
	if !regexp.MustCompile(`^\d+\.\d+\.\d+$`).MatchString(Version) {
		t.Errorf("got %q", Version)
	}
}
