// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.

package compose

import (
	"context"
	"os/exec"
	"strings"
	"testing"
)

// These texts come from Compose itself. Run this again when its version changes.
func TestCheck(t *testing.T) {
	if exec.Command("docker", "compose", "version").Run() != nil {
		t.Skip("no docker compose")
	}
	const img = "services:\n  web:\n    image: nginx\n"
	for _, c := range []struct {
		in, want string
		line     int
		valid    bool
	}{
		{img, "", 0, true},
		{img + "    prots: [\"80:80\"]\n", "Unknown key prots.", 4, false},
		{img + "    ports: \"80:80\"\n", "ports must be a list", 4, false},
		{"services:\n  web:\n   image: nginx\n  bad\n", "could not find expected", 0, false},
		{img + "    volumes: [\"foo:/x\"]\n", "undefined volume foo", 0, false},
		{"services:\n  web:\n    restart: always\n", "neither an image nor a build", 0, false},
		{"services:\n  web:\n    image: nginx:${TAG:?set a tag}\n", "TAG needs a value", 3, true},
		{img + "    env_file: none.env\n", "does not exist yet", 4, true},
		{"", "", 0, false},
	} {
		r := Check(context.Background(), t.TempDir(), "compose.yml", []byte(c.in))
		text, line := "", 0
		if len(r.Problems) > 0 {
			text = r.Problems[0].Message
			if l := r.Problems[0].Line; l != nil {
				line = *l
			}
		}
		if r.Valid != c.valid || !strings.Contains(text, c.want) || c.line > 0 && line != c.line {
			t.Errorf("%q\ngives valid=%v %+v", c.in, r.Valid, r.Problems)
		}
	}
}
