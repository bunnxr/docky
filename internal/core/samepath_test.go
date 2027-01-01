// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.

package core

import (
	"os"
	"testing"
)

func TestLink(t *testing.T) {
	b := t.TempDir()
	dir := b + "/docker"
	os.MkdirAll(dir+"/web", 0o755)
	os.MkdirAll(b+"/empty", 0o755)
	os.MkdirAll(b+"/full/x", 0o755)
	for p, want := range map[string]bool{"/root/docker": true, "/empty": true, "/full": false, "/docker": false, "/docker/stacks": false} {
		if link(b+p, dir) != want {
			t.Errorf("%s: not %v", p, want)
		}
		if want && !link(b+p, dir) {
			t.Errorf("%s: not after a restart", p)
		}
		if _, err := os.Stat(b + p + "/web"); want && err != nil {
			t.Error(err)
		}
	}
	if _, err := os.Stat(b + "/full/x"); err != nil {
		t.Error("a full folder was touched")
	}
	if l, _ := os.ReadDir(dir); len(l) != 1 {
		t.Error("something was made in the docker folder")
	}
}
