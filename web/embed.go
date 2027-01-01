// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.

// Package web carries the built frontend inside the program.
package web

import "embed"

//go:embed all:dist
var Dist embed.FS
