package server

// The types in this file are what the API answers with. tygo writes them
// into frontend/src/api/gen for the UI (mise run types), so a slice must never be
// answered as null: make it, even when it is empty.

// Error is the answer to a request that failed.
type Error struct {
	Error string `json:"error"`
}

// Status tells whether the server is up.
type Status struct {
	// Build names the UI in the server. A page made from another build
	// loads itself again.
	Build string `json:"build"`
}
