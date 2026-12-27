// Package version holds the number of the release.
package version

import "runtime/debug"

// Version is the current release. tagpr raises it, by changing the first
// such number in this file: write no other one above it.
const Version = "0.0.0"

// String is the version, with the commit it was built from when the build
// knows it. One in a clone does. One in a worktree made by git worktree does
// not, since Go takes only a .git that is a directory for a repository.
func String() string {
	info, ok := debug.ReadBuildInfo()
	if !ok {
		return Version
	}
	return format(Version, info.Settings)
}

func format(version string, settings []debug.BuildSetting) string {
	var commit, dirty string
	for _, s := range settings {
		switch {
		case s.Key == "vcs.revision":
			commit = s.Value[:min(len(s.Value), 7)]
		case s.Key == "vcs.modified" && s.Value == "true":
			dirty = "-dirty"
		}
	}
	if commit == "" {
		return version
	}
	return version + " (" + commit + dirty + ")"
}
