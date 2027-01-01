// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.

package core

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/bunnxr/docky/internal/store"
)

// The check runs once a day at 03:00 in India, which is 21:30 UTC all year.
func nextCheck(now time.Time) time.Time {
	now = now.UTC()
	t := time.Date(now.Year(), now.Month(), now.Day(), 21, 30, 0, 0, time.UTC)
	if !t.After(now) {
		t = t.AddDate(0, 0, 1)
	}
	return t
}

func (c *Core) nightly() {
	for {
		select {
		case <-c.ctx.Done():
			return
		case <-time.After(time.Until(nextCheck(time.Now()))):
			c.CheckUpdates(c.ctx)
			time.Sleep(time.Second)
		}
	}
}

// hasUpdate compares an image with what the registry had at the last check. Needs the lock.
func (h *host) hasUpdate(v *Container, known map[string]store.Checked) (bool, bool) {
	k, ok := known[v.Image]
	img := h.images[v.ImageID]
	if !ok || k.Digest == "" || img == nil || len(img.RepoDigests) == 0 {
		return false, false
	}
	for _, d := range img.RepoDigests {
		if strings.HasSuffix(d, "@"+k.Digest) {
			return false, false
		}
	}
	return true, k.Undone == k.Digest
}

// CheckUpdates asks each registry for the newest digest of every image in use. Nothing is downloaded.
func (c *Core) CheckUpdates(ctx context.Context) {
	c.checking.Lock() // one at a time; a second click waits for its turn and asks again
	defer c.checking.Unlock()
	names := map[string]bool{}
	c.mu.Lock()
	for _, h := range c.hosts {
		for _, v := range h.containers {
			img := h.images[v.ImageID]
			// pinned images have no newer one, local images have no registry
			if img == nil || len(img.RepoDigests) == 0 || strings.Contains(v.Image, "@") || strings.HasPrefix(v.Image, "sha256:") {
				continue
			}
			names[v.Image] = true
		}
	}
	c.mu.Unlock()
	found := map[string]string{}
	failed := 0
	var mu sync.Mutex
	var wg sync.WaitGroup
	slots := make(chan struct{}, 4)
	for n := range names {
		wg.Add(1)
		slots <- struct{}{}
		go func() {
			defer func() { <-slots; wg.Done() }()
			d, err := Digest(ctx, n)
			mu.Lock()
			defer mu.Unlock()
			if err != nil {
				failed++
			} else {
				found[n] = d
			}
		}()
	}
	wg.Wait()
	now := time.Now()
	c.Store.Update(func(d *store.Data) {
		m := map[string]store.Checked{}
		for n := range names {
			x := d.Images[n]
			if f := found[n]; f != "" {
				x.Digest = f
			}
			if x.Digest != "" {
				m[n] = x
			}
		}
		d.Images, d.CheckedAt, d.Failed = m, &now, failed
	})
	c.Refresh()
}

var challenge = regexp.MustCompile(`(\w+)="([^"]*)"`)

var registry = &http.Client{Timeout: 10 * time.Second}

// Digest asks a registry which image a tag points to now.
func Digest(ctx context.Context, ref string) (string, error) {
	repo, tag := splitRef(ref)
	host := "registry-1.docker.io"
	if first, rest, ok := strings.Cut(repo, "/"); ok && (strings.ContainsAny(first, ".:") || first == "localhost") {
		host, repo = first, rest
		if host == "docker.io" || host == "index.docker.io" {
			host = "registry-1.docker.io"
		}
	}
	if host == "registry-1.docker.io" && !strings.Contains(repo, "/") {
		repo = "library/" + repo
	}
	scheme := "https"
	if strings.HasPrefix(host, "localhost") || strings.HasPrefix(host, "127.") {
		scheme = "http"
	}
	u := fmt.Sprintf("%s://%s/v2/%s/manifests/%s", scheme, host, repo, tag)
	token := ""
	for range 2 {
		req, err := http.NewRequestWithContext(ctx, "HEAD", u, nil)
		if err != nil {
			return "", err
		}
		req.Header.Set("Accept", "application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json")
		req.Header.Set("User-Agent", "docky")
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		res, err := registry.Do(req)
		if err != nil {
			return "", err
		}
		res.Body.Close()
		if res.StatusCode == 200 {
			if d := res.Header.Get("Docker-Content-Digest"); d != "" {
				return d, nil
			}
			return "", fmt.Errorf("no digest")
		}
		if res.StatusCode != 401 || token != "" {
			return "", fmt.Errorf("the registry answered %s", res.Status)
		}
		p := map[string]string{}
		for _, m := range challenge.FindAllStringSubmatch(res.Header.Get("WWW-Authenticate"), -1) {
			p[m[1]] = m[2]
		}
		if !strings.HasPrefix(p["realm"], "https://") && scheme == "https" {
			return "", fmt.Errorf("no way to log in")
		}
		q := url.Values{"service": {p["service"]}, "scope": {"repository:" + repo + ":pull"}}
		treq, err := http.NewRequestWithContext(ctx, "GET", p["realm"]+"?"+q.Encode(), nil)
		if err != nil {
			return "", err
		}
		treq.Header.Set("User-Agent", "docky")
		tres, err := registry.Do(treq)
		if err != nil {
			return "", err
		}
		var t struct {
			Token  string `json:"token"`
			Access string `json:"access_token"`
		}
		err = json.NewDecoder(io.LimitReader(tres.Body, 1<<20)).Decode(&t)
		tres.Body.Close()
		if token = cmpOr(t.Token, t.Access); err != nil || token == "" {
			return "", fmt.Errorf("no access")
		}
	}
	return "", fmt.Errorf("no access")
}
