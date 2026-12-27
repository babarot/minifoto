package config

import (
	"fmt"
	"io"
	"log/slog"
)

// Secret is a string that no log, error or JSON shows, whatever holds it. It
// is behind a pointer because fmt cannot call Format on a field that is not
// exported, and prints what is there: an address, this way.
type Secret struct{ s *string }

const hidden = "[hidden]"

// NewSecret hides s.
func NewSecret(s string) Secret { return Secret{&s} }

// Reveal gives the string itself, for the one place that sends it.
func (s Secret) Reveal() string {
	if s.s == nil {
		return ""
	}
	return *s.s
}

// Format stands in for every verb, since %d or %x would show it as well.
func (s Secret) Format(f fmt.State, _ rune) { _, _ = io.WriteString(f, hidden) }

// LogValue is what log/slog writes.
func (s Secret) LogValue() slog.Value { return slog.StringValue(hidden) }

// MarshalText is what encoding/json writes.
func (s Secret) MarshalText() ([]byte, error) { return []byte(hidden), nil }
