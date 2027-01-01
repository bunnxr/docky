// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.

package core

import (
	"context"
	"os"
	"strings"
	"testing"
	"time"
)

func TestNextCheck(t *testing.T) {
	ist := time.FixedZone("IST", 5*3600+1800)
	for _, s := range []string{"2027-01-01T02:59:00", "2027-01-01T03:00:00", "2027-06-30T23:00:00"} {
		now, _ := time.ParseInLocation("2006-01-02T15:04:05", s, ist)
		n := nextCheck(now)
		if l := n.In(ist); l.Hour() != 3 || l.Minute() != 0 || !n.After(now) || n.Sub(now) > 24*time.Hour {
			t.Errorf("%s gives %s", s, l)
		}
	}
}

// DOCKY_LIVE=1 asks real registries.
func TestDigestLive(t *testing.T) {
	if os.Getenv("DOCKY_LIVE") == "" {
		t.Skip("set DOCKY_LIVE=1")
	}
	for _, n := range []string{"traefik/whoami", "nginx:alpine", "ghcr.io/linuxserver/baseimage-alpine:3.20", "quay.io/prometheus/busybox:latest", "gcr.io/distroless/static:latest"} {
		d, err := Digest(context.Background(), n)
		if err != nil || !strings.HasPrefix(d, "sha256:") {
			t.Errorf("%s: %q %v", n, d, err)
		}
		t.Log(n, d)
	}
}
