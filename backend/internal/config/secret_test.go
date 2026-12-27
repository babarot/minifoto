package config

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"testing"
)

func TestSecretIsNeverShown(t *testing.T) {
	c := Config{Listen: "127.0.0.1:1", Token: NewSecret("abc"), ImmichKey: NewSecret("abc")}
	type client struct {
		key    Secret
		nested struct{ keys []Secret }
	}
	inside := client{key: c.Token}
	inside.nested.keys = []Secret{c.Token}
	var out bytes.Buffer
	for _, verb := range []string{"%v", "%+v", "%#v", "%s", "%q", "%x", "%X", "%d"} {
		fmt.Fprintf(&out, verb+"\n", c)
		fmt.Fprintf(&out, verb+"\n", &c.Token)
		fmt.Fprintf(&out, verb+"\n", inside)
		fmt.Fprintf(&out, verb+"\n", &inside)
		fmt.Fprintf(&out, verb+"\n", []Secret{c.Token})
	}
	fmt.Fprintln(&out, errors.Join(fmt.Errorf("with %v", c.Token)))
	slog.New(slog.NewTextHandler(&out, nil)).Info("text", "config", c, "client", inside, "token", c.Token)
	slog.New(slog.NewJSONHandler(&out, nil)).Info("json", "config", c, "client", inside, "token", c.Token)
	if err := json.NewEncoder(&out).Encode(c); err != nil {
		t.Fatal(err)
	}
	for _, shown := range []string{"abc", "616263", "97 98 99"} {
		if strings.Contains(strings.ToLower(out.String()), shown) {
			t.Errorf("%q is in the output:\n%s", shown, out.String())
		}
	}
	if (Secret{}).Reveal() != "" || c.Token.Reveal() != "abc" {
		t.Error("Reveal does not give the secret")
	}
}
