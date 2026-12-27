package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"os"
	"os/exec"
	"slices"
	"strings"
	"testing"
)

// layers are the packages and what each may import, from the bottom up. A
// package imports only packages of lower layers. minifoto is made with the
// standard library alone, and what is not in harmless belongs to the packages
// named in reach. Test files are not checked.
//
// A package not in the table fails the test, so a new one is placed here on
// purpose.
var layers = []layer{
	{"internal/config", 1, nil},
	{"internal/photo", 1, nil},
	{"internal/version", 1, nil},
	{"internal/webui", 1, nil},
	{"internal/immich", 2, []string{"internal/config", "internal/photo"}},
	{"internal/immichtest", 2, nil},
	{"internal/library", 2, []string{"internal/photo"}},
	{"internal/store", 2, []string{"internal/photo"}},
	{"internal/server", 3, []string{"internal/library", "internal/photo"}},
	{"internal/sync", 3, []string{"internal/library", "internal/photo"}},
	{"internal/app", 4, []string{
		"internal/config", "internal/immich", "internal/library", "internal/server", "internal/store", "internal/sync", "internal/version",
		"internal/webui",
	}},
	{"internal/e2eserver", 5, []string{"internal/app", "internal/config", "internal/immichtest", "internal/webui"}},
	{"", 5, []string{"internal/app"}},
}

type layer struct {
	pkg   string
	layer int
	local []string
}

// harmless are the packages that touch nothing outside the process. Any may
// use them.
var harmless = []string{
	"bufio", "bytes", "cmp", "compress/gzip", "context", "crypto/rand", "crypto/sha256", "crypto/subtle", "embed", "encoding/base64",
	"encoding/binary", "encoding/hex", "encoding/json", "errors", "fmt", "html", "image", "image/color", "image/jpeg", "io", "io/fs",
	"log/slog", "maps", "math", "math/rand/v2", "net/netip", "net/url", "path", "regexp", "slices", "strconv", "strings",
	"sync", "sync/atomic", "time",
}

// reach are the other packages in use, and who may import each. One that is
// in neither fails the test: whether it reaches out is decided when it comes.
var reach = map[string][]string{
	"flag":              {"internal/app"},
	"net":               {"internal/app", "internal/e2eserver", "internal/immich"},
	"net/http":          {"internal/app", "internal/immich", "internal/immichtest", "internal/server"},
	"net/http/httptest": {"internal/immichtest"},
	"os":                {"", "internal/app", "internal/config", "internal/e2eserver", "internal/store"},
	"os/signal":         {"internal/app"},
	"path/filepath":     {"internal/config", "internal/e2eserver", "internal/store"},
	"runtime":           {"internal/server"},
	"runtime/debug":     {"internal/server", "internal/version"},
	"syscall":           {"internal/app"},
}

const module = "github.com/babarot/minifoto/backend"

type goPackage struct {
	ImportPath string
	Imports    []string
}

// listPackages lists what is built for goos: a file for another system is
// not among the files of this one.
func listPackages(t *testing.T, goos string) []goPackage {
	t.Helper()
	cmd := exec.Command("go", "list", "-json=ImportPath,Imports", "./...")
	cmd.Env = append(os.Environ(), "GOOS="+goos, "CGO_ENABLED=0")
	out, err := cmd.Output()
	if err != nil {
		t.Fatalf("go list: %v", err)
	}
	var pkgs []goPackage
	dec := json.NewDecoder(bytes.NewReader(out))
	for {
		var p goPackage
		if err := dec.Decode(&p); errors.Is(err, io.EOF) {
			return pkgs
		} else if err != nil {
			t.Fatal(err)
		}
		pkgs = append(pkgs, p)
	}
}

func TestArchitecture(t *testing.T) {
	for _, goos := range []string{"darwin", "linux"} {
		t.Run(goos, func(t *testing.T) {
			for _, p := range listPackages(t, goos) {
				for _, problem := range problems(p) {
					t.Error(problem)
				}
			}
		})
	}
}

func problems(p goPackage) []string {
	rel := strings.TrimPrefix(strings.TrimPrefix(p.ImportPath, module), "/")
	i := slices.IndexFunc(layers, func(l layer) bool { return l.pkg == rel })
	if i < 0 {
		return []string{p.ImportPath + " is not in the table of layers"}
	}
	var found []string
	say := func(imp, why string) { found = append(found, p.ImportPath+" imports "+imp+", "+why) }
	for _, imp := range p.Imports {
		if dep, ok := strings.CutPrefix(imp, module+"/"); ok {
			if !slices.Contains(layers[i].local, dep) {
				say(dep, "which the table does not allow it")
			}
			continue
		}
		if first, _, _ := strings.Cut(imp, "/"); strings.Contains(first, ".") {
			say(imp, "which is not in the standard library")
			continue
		}
		if slices.Contains(harmless, imp) {
			continue
		}
		if who, ok := reach[imp]; !ok {
			say(imp, "which is in neither harmless nor reach")
		} else if !slices.Contains(who, rel) {
			say(imp, "which only some packages may (see reach)")
		}
	}
	return found
}

func TestArchitectureFinds(t *testing.T) {
	for _, tt := range []struct {
		pkg, imp string
		found    int
	}{
		{"internal/server", "strings", 0},
		{"internal/server", "net/http", 0},
		{"internal/server", "os", 1},
		{"internal/server", "syscall", 1},
		{"internal/server", "net/http/httputil", 1},
		{"internal/server", "example.com/x", 1},
		{"internal/server", module + "/internal/config", 1},
		{"internal/new", "strings", 1},
	} {
		got := problems(goPackage{ImportPath: module + "/" + tt.pkg, Imports: []string{tt.imp}})
		if len(got) != tt.found {
			t.Errorf("%s importing %s: found %q, want %d", tt.pkg, tt.imp, got, tt.found)
		}
	}
}

// TestLayersGoDownward checks the table itself.
func TestLayersGoDownward(t *testing.T) {
	place := map[string]int{}
	for _, l := range layers {
		place[l.pkg] = l.layer
	}
	for _, l := range layers {
		for _, dep := range l.local {
			if at, ok := place[dep]; !ok || at >= l.layer {
				t.Errorf("%q (layer %d) may import %q (layer %d, in the table: %v)", l.pkg, l.layer, dep, at, ok)
			}
		}
	}
}
