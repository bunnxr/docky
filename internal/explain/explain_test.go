// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.

package explain

import "testing"

func TestFailure(t *testing.T) {
	for text, want := range map[string]string{
		`Bind for 0.0.0.0:8080 failed: port is already allocated`:                                             "port",
		`failed to bind host port 0.0.0.0:80/tcp: address already in use`:                                     "port",
		`failed to resolve reference "docker.io/library/nginx:nope": docker.io/library/nginx:nope: not found`: "image",
		`pull access denied for secret/thing, repository does not exist`:                                      "image",
		`error while interpolating x: required variable TAG is missing a value: set a tag`:                    "variable",
		`env file /docker/a/.env not found: stat /docker/a/.env: no such file`:                                "path",
		`network proxy declared as external, but could not be found`:                                          "network",
		`Conflict. The container name "/web" is already in use by container "x"`:                              "name",
		`error gathering device information while adding custom device "/dev/dri": no such file`:              "device",
	} {
		if r := Failure(text, func(string) string { return "" }); r == nil || r.Kind != want {
			t.Errorf("%s: %+v, want %s", text, r, want)
		}
	}
	if r := Failure("something nobody has seen", func(string) string { return "" }); r != nil {
		t.Errorf("guessed: %+v", r)
	}
}
