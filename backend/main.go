// Command minifoto serves a photo app for a family, in front of Immich.
package main

import (
	"os"

	"github.com/babarot/minifoto/backend/internal/app"
)

func main() {
	os.Exit(app.Main(os.Args[1:], os.Stdout, os.Stderr))
}
