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
	if got.Listen != "127.0.0.1:8030" || got.ImmichURL != "http://localhost:2283" {
		t.Errorf("got %+v", got)
	}
	if got.Token.Reveal() != goodToken || got.ImmichKey.Reveal() != "key" {
		t.Error("the secrets are not those of the files")
	}
}

func TestThumbnailVersion(t *testing.T) {
	for _, tt := range []struct {
		setting string
		want    int
		ok      bool
	}{
		{"", 0, true},
		{`, "thumbnail_version": 0`, 0, true},
		{`, "thumbnail_version": 1`, 1, true},
		{`, "thumbnail_version": 999999999`, 999999999, true},
		{`, "thumbnail_version": 1000000000`, 0, false},
		{`, "thumbnail_version": -1`, 0, false},
		{`, "thumbnail_version": 1.5`, 0, false},
		{`, "thumbnail_version": "1"`, 0, false},
	} {
		dir := t.TempDir()
		write(t, dir, "config.json", strings.TrimSuffix(goodFile, "}")+tt.setting+"}", 0o644)
		write(t, dir, "url-token", goodToken, 0o600)
		write(t, dir, "immich-api-key", "key", 0o600)
		got, err := Load(dir)
		switch {
		case tt.ok && (err != nil || got.ThumbnailVersion != tt.want):
			t.Errorf("%q: got %d, %v, want %d", tt.setting, got.ThumbnailVersion, err, tt.want)
		case !tt.ok && (err == nil || !strings.Contains(err.Error(), "thumbnail_version")):
			t.Errorf("%q: got %v, want an error with the name of the setting", tt.setting, err)
		}
	}
}

func TestCheckRefuses(t *testing.T) {
	good := Config{
		Listen: "127.0.0.1:8030", ImmichURL: "http://localhost:2283",
		Token: NewSecret(goodToken), ImmichKey: NewSecret("key"),
	}
	if err := good.Check(); err != nil {
		t.Fatal(err)
	}
	for name, tt := range map[string]struct {
		change func(*Config)
		want   string
	}{
		"no Immich":        {func(c *Config) { c.ImmichURL = "" }, "immich_url"},
		"not a URL":        {func(c *Config) { c.ImmichURL = "http://[private" }, "immich_url"},
		"another protocol": {func(c *Config) { c.ImmichURL = "ftp://private" }, "immich_url"},
		"no host":          {func(c *Config) { c.ImmichURL = "http://" }, "immich_url"},
		"a password in it": {func(c *Config) { c.ImmichURL = "http://user:private@localhost" }, "immich_url"},
		"no API key":       {func(c *Config) { c.ImmichKey = Secret{} }, "immich-api-key"},
		"an empty API key": {func(c *Config) { c.ImmichKey = NewSecret("") }, "immich-api-key"},
		"no token":         {func(c *Config) { c.Token = Secret{} }, "url-token"},
	} {
		c := good
		tt.change(&c)
		if err := c.Check(); err == nil || !strings.Contains(err.Error(), tt.want) || strings.Contains(err.Error(), "private") {
			t.Errorf("%s: got %v, want an error with %q", name, err, tt.want)
		}
	}
}

func TestLoadRefuses(t *testing.T) {
	tests := []struct {
		name, file, token string
		mode              os.FileMode
		want              string
	}{
		{"every address", `{"listen": "0.0.0.0:8030", "immich_url": "http://localhost:2283"}`, goodToken, 0o600, "name one address"},
		{"every address, of IPv6", `{"listen": "[::]:8030", "immich_url": "http://localhost:2283"}`, goodToken, 0o600, "name one address"},
		{"every address, of IPv4 in IPv6", `{"listen": "[::ffff:0.0.0.0]:8030", "immich_url": "http://localhost:2283"}`, goodToken, 0o600, "name one address"},
		{"every address, by a network card", `{"listen": "[::%lo0]:8030", "immich_url": "http://localhost:2283"}`, goodToken, 0o600, "name one address"},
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
