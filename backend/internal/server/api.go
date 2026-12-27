package server

// The types in this file are what the API answers with. tygo writes them
// into frontend/src/api/gen for the UI (mise run types), so a slice must never be
// answered as null: make it, even when it is empty.

// Failure is the answer to a request that failed. It holds no words for the
// screen: the UI has them, in the language of the reader.
type Failure struct {
	Code FailureCode `json:"code"`
}

// FailureCode names why a request failed.
type FailureCode string

// The reasons a request fails.
const (
	// NoSuchAPI is for a path or a method the API does not have.
	NoSuchAPI FailureCode = "no_such_api"
	// NotFromUI is for a change asked for without the header the UI sends.
	NotFromUI FailureCode = "not_from_ui"
	// NoPicture is for a picture that is not made yet, or a photo that is
	// not there.
	NoPicture FailureCode = "no_picture"
	// ImmichFailed is for what Immich did not give, as when it is down.
	ImmichFailed FailureCode = "immich_failed"
)

// Status tells whether the server is up.
type Status struct {
	// Build names the UI in the server. A page made from another build
	// loads itself again.
	Build string `json:"build"`
}
