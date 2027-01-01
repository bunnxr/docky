// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.

package core

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/bunnxr/docky/internal/engine"
)

// serverPath gives the docker folder the path it has on the server. People mount any folder as /docker,
// but Docker reads the paths in a compose file on the server, so ./data must not become /docker/x/data.
// A link inside Docky's container makes the server's path work here too, and everything uses that one.
// It also tells whether Docky is on a Docker network of its own instead of the server's.
func serverPath(ctx context.Context, dir string) (path string, bridged bool) {
	id := findSelf()
	if id == "" {
		return dir, false
	}
	cl, err := engine.New("unix:///var/run/docker.sock", nil)
	if err != nil {
		return dir, false
	}
	ctx, stop := context.WithTimeout(ctx, 10*time.Second)
	defer stop()
	for {
		r, err := cl.Inspect(ctx, id)
		if err == nil {
			bridged = r.HostConfig.NetworkMode != "host"
			for _, m := range r.Mounts {
				if m.Type == "bind" && m.Destination == dir && link(m.Source, dir) {
					return m.Source, bridged
				}
			}
			return dir, bridged
		}
		select {
		case <-ctx.Done():
			return dir, false
		case <-time.After(500 * time.Millisecond):
		}
	}
}

// link makes path lead to dir. It never touches anything but an empty folder or an old link of its own,
// and never makes the link inside the docker folder itself.
func link(path, dir string) bool {
	path = filepath.Clean(path)
	if path == dir || path == "/" || strings.HasPrefix(path, dir+"/") {
		return false
	}
	if i, err := os.Lstat(path); err == nil {
		if t, err := os.Readlink(path); err == nil && t == dir {
			return true
		}
		if !i.IsDir() || os.Remove(path) != nil { // Remove takes only empty folders
			return false
		}
	}
	return os.MkdirAll(filepath.Dir(path), 0o755) == nil && os.Symlink(dir, path) == nil
}
