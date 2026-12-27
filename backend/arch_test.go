package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"os/exec"
	"slices"
	"strings"
	"testing"
)

// layers are the packages and what each may import, from the bottom up. A
// package imports only packages of lower layers. minifoto is made with the
// standard library alone, and the parts of it that reach outside the process
// belong to the packages named in reach. Test files are not checked.
//
// A package not in the table fails the test, so a new one is placed here on
// purpose.
var layers = []layer{
	{"internal/config", 1, nil},
	{"internal/webui", 1, nil},
	{"internal/server", 3, nil},
	{"internal/app", 4, []string{"internal/config", "internal/server", "internal/webui"}},
	{"internal/e2eserver", 5, []string{"internal/app", "internal/config", "internal/webui"}},
	{"", 5, []string{"internal/app"}},
}

type layer struct {
	pkg   string
	layer int
	local []string
}

var reach = map[string][]string{
	"net":      {"internal/app", "internal/e2eserver"},
	"net/http": {"internal/app", "internal/server"},
	"os":       {"", "internal/app", "internal/config", "internal/e2eserver"},
	"os/exec":  {},
}

const module = "github.com/babarot/minifoto/backend"

type goPackage struct {
	ImportPath string
	Imports    []string
}

func listPackages(t *testing.T) []goPackage {
	t.Helper()
	out, err := exec.Command("go", "list", "-json=ImportPath,Imports", "./...").Output()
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
	for _, p := range listPackages(t) {
		rel := strings.TrimPrefix(strings.TrimPrefix(p.ImportPath, module), "/")
		i := slices.IndexFunc(layers, func(l layer) bool { return l.pkg == rel })
		if i < 0 {
			t.Errorf("%s is not in the table of layers", p.ImportPath)
			continue
		}
		for _, imp := range p.Imports {
			if dep, ok := strings.CutPrefix(imp, module+"/"); ok {
				if !slices.Contains(layers[i].local, dep) {
					t.Errorf("%s imports %s, which the table does not allow it", p.ImportPath, dep)
				}
				continue
			}
			if first, _, _ := strings.Cut(imp, "/"); strings.Contains(first, ".") {
				t.Errorf("%s imports %s, which is not in the standard library", p.ImportPath, imp)
			}
			if who, ok := reach[imp]; ok && !slices.Contains(who, rel) {
				t.Errorf("%s imports %s, which only %q may", p.ImportPath, imp, who)
			}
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
