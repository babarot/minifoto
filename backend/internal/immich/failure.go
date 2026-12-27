package immich

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
)

// failure is every error of this package. The errors of net/http, of JSON
// and of times hold addresses and pieces of an answer, so none of them is in
// here: only what was being done, and what kind of thing went wrong.
type failure struct {
	doing, what string
	// is lets errors.Is tell some of them apart.
	is error
}

func (f *failure) Error() string { return "immich: " + f.doing + ": " + f.what }
func (f *failure) Unwrap() error { return f.is }

// What an answer can be wrong in.
const (
	notWhole   = "something is missing from the answer"
	notADate   = "a date that is none"
	outOfRange = "a date out of range"
)

func fail(doing, what string) error { return &failure{doing: doing, what: what} }

// broken says why nothing, or not all, came from Immich.
func broken(ctx context.Context, doing string, err error) error {
	// Ask the context first: the error may only tell that the connection
	// was closed because of it
	if err := ctx.Err(); err != nil {
		return stopped(doing, err)
	}
	for _, is := range []error{context.Canceled, context.DeadlineExceeded} {
		if errors.Is(err, is) {
			return stopped(doing, is)
		}
	}
	if outer, ok := errors.AsType[*url.Error](err); ok {
		err = outer.Err
	}
	var wrongType *json.UnmarshalTypeError
	var wrongSyntax *json.SyntaxError
	var slow interface{ Timeout() bool }
	switch {
	case errors.As(err, &wrongType):
		// Field is a name in our types. Value would be from the answer
		return fail(doing, "the answer has another type in "+fmt.Sprintf("%q", wrongType.Field))
	case errors.As(err, &wrongSyntax):
		return fail(doing, "the answer is not JSON")
	case errors.Is(err, io.EOF), errors.Is(err, io.ErrUnexpectedEOF):
		return fail(doing, "the connection was closed")
	case errors.As(err, &slow) && slow.Timeout():
		return fail(doing, "no answer in time")
	}
	return fail(doing, fmt.Sprintf("no answer (%T)", err))
}

func stopped(doing string, is error) error {
	what := "given up"
	if errors.Is(is, context.DeadlineExceeded) {
		what = "no answer in time"
	}
	return &failure{doing: doing, what: what, is: is}
}
