package immich

import "testing"

// TestTransportHasNoProxy is what lets transport.go make an http.Client. A
// proxy would be sent the API key.
func TestTransportHasNoProxy(t *testing.T) {
	if newTransport().Proxy != nil {
		t.Error("the transport has a proxy")
	}
}
