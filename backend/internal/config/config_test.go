package config

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const (
	goodFile  = `{"listen": "127.0.0.1:8030", "immich_url": "http://localhost:2283/"}`
	goodToken = "abcdefghijklmnopqrstuv"
)

func write(t *testing.T, dir, name, content string, mode os.FileMode) {
	t.Helper()
	path := filepath.Join(dir, name)
	if err := os.WriteFile(path, []byte(content), mode); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(path, mode); err != nil {
		t.Fatal(err)
	}
}

func TestLoad(t *testing.T) {
	dir := t.TempDir()
	write(t, dir, "config.json", goodFile, 0o644)
	write(t, dir, "url-token", goodToken+"\n", 0o600)
	write(t, dir, "immich-api-key", "key\n", 0o600)
	got, err := Load(dir)
	if err != nil {
		t.Fatal(err)
	}
	want := Config{Listen: "127.0.0.1:8030", ImmichURL: "http://localhost:2283", Token: goodToken, ImmichKey: "key"}
	if got != want {
		t.Errorf("got %+v, want %+v", got, want)
	}
}

func TestLoadRefuses(t *testing.T) {
	tests := []struct {
		name, file, token string
		mode              os.FileMode
		want              string
	}{
		{"every address", `{"listen": "0.0.0.0:8030", "immich_url": "http://localhost:2283"}`, goodToken, 0o600, "name one address"},
		{"no address", `{"listen": ":8030", "immich_url": "http://localhost:2283"}`, goodToken, 0o600, "want an address"},
		{"an unknown setting", `{"lissten": "127.0.0.1:8030"}`, goodToken, 0o600, "unknown field"},
		{"no Immich", `{"listen": "127.0.0.1:8030"}`, goodToken, 0o600, "immich_url"},
		{"a short token", goodFile, "secret", 0o600, "22 or more"},
		{"a token with a slash", goodFile, goodToken + "/x", 0o600, "22 or more"},
		{"a token others can read", goodFile, goodToken, 0o644, "chmod 600"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			dir := t.TempDir()
			write(t, dir, "config.json", tt.file, 0o644)
			write(t, dir, "url-token", tt.token, tt.mode)
			write(t, dir, "immich-api-key", "key", 0o600)
			_, err := Load(dir)
			if err == nil || !strings.Contains(err.Error(), tt.want) {
				t.Fatalf("got %v, want an error with %q", err, tt.want)
			}
			if strings.Contains(err.Error(), tt.token) {
				t.Errorf("the error holds the token: %v", err)
			}
		})
	}
}
