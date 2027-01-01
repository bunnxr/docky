// Package web carries the built frontend inside the program.
package web

import "embed"

//go:embed all:dist
var Dist embed.FS
