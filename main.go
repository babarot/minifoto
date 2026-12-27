// Command miniroll serves a photo app for a family, in front of Immich.
package main

import (
	"os"

	"github.com/babarot/miniroll/internal/app"
)

func main() {
	os.Exit(app.Main(os.Args[1:], os.Stderr))
}
