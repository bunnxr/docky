// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.

package convert

import (
	"context"
	"os/exec"
	"strings"
	"testing"

	"github.com/bunnxr/docky/internal/compose"
)

// The commands are only translated, never run.
func TestConvert(t *testing.T) {
	check := exec.Command("docker", "compose", "version").Run() == nil
	for cmd, want := range map[string][]string{
		"docker run -d --name web -p 8080:80 nginx":                                                                                             {"image: nginx", "container_name: web", `"8080:80"`},
		"$ sudo docker run -dit -v ./a:/a -v data:/b:ro -e A=1 -e 'B=two words' --restart always x/y:1":                                         {"image: x/y:1", "./a:/a", "data:/b:ro", "two words", "restart: always", "tty: true"},
		"docker container run --gpus all --network host --cap-add NET_ADMIN --device /dev/dri a:b":                                              {"network_mode: host", "NET_ADMIN", "/dev/dri"},
		"docker run --memory=512m --cpus 1.5 --shm-size 64m --user 1000:1000 -w /app --init a sh -c \"echo $HOME\"":                             {"mem_limit: 512m", "cpus: 1.5", "working_dir: /app", "init: true"},
		"docker run -d \\\n  --name=multi \\\n  -p 53:53/udp \\\n  --label a.b=c \\\n  --health-cmd 'curl -f x' --health-interval 5s \\\n  img": {"53:53/udp", "a.b", "healthcheck", "interval: 5s"},
		"podman run --rm -it alpine": {"image: alpine"},
	} {
		r, err := Convert(cmd)
		if err != nil {
			t.Errorf("%s: %v", cmd, err)
			continue
		}
		for _, w := range want {
			if !strings.Contains(r.Compose, w) {
				t.Errorf("%s\nhas no %q:\n%s", cmd, w, r.Compose)
			}
		}
		if check {
			if c := compose.Check(context.Background(), t.TempDir(), "compose.yml", []byte(r.Compose)); !c.Valid {
				t.Errorf("%s\nCompose says no: %+v\n%s", cmd, c.Problems, r.Compose)
			}
		}
	}
	for _, bad := range []string{"", "ls -la", "docker run", "docker ps", "docker run -p", "docker run 'nginx"} {
		if r, err := Convert(bad); err == nil {
			t.Errorf("%q gives %s", bad, r.Compose)
		}
	}
}
