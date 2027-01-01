// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.

package core

import (
	"context"
	"encoding/json"
	"strings"
	"sync"
	"time"

	"github.com/bunnxr/docky/internal/engine"
)

const every = 2 * time.Second

type reading struct {
	at         time.Time
	cpu, sys   uint64
	rx, tx     uint64
	net        bool
	cpuPercent *float64
	up, down   *float64
}

// metrics reads the figures, but only while a page is looking.
func (c *Core) metrics() {
	for {
		select {
		case <-c.ctx.Done():
			return
		case <-c.wake:
		}
		quick := true
		for c.watched() {
			start := time.Now()
			c.round()
			d := every - time.Since(start)
			if quick { // the second reading soon, so the first figures do not take long
				d, quick = 700*time.Millisecond, false
			}
			select {
			case <-c.ctx.Done():
				return
			case <-time.After(max(d, 200*time.Millisecond)):
			}
		}
		c.mu.Lock()
		for _, h := range c.hosts {
			h.prev = map[string]reading{}
		}
		c.mu.Unlock()
	}
}

func (c *Core) watched() bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	for s := range c.subs {
		if s.stats {
			return true
		}
	}
	return false
}

func (c *Core) round() {
	c.mu.Lock()
	var wg sync.WaitGroup
	for _, h := range c.hosts {
		if h.state != "up" {
			continue
		}
		var ids []string
		nets := map[string]string{}
		for id, v := range h.containers {
			if v.State == "running" {
				ids = append(ids, id)
				nets[id] = v.Network
			}
		}
		if len(ids) > 0 {
			wg.Add(1)
			go func() { defer wg.Done(); c.read(h, ids, nets) }()
		}
	}
	c.mu.Unlock()
	wg.Wait()
}

func (c *Core) read(h *host, ids []string, nets map[string]string) {
	ctx, stop := context.WithTimeout(c.ctx, 5*time.Second)
	defer stop()
	var mu sync.Mutex
	got := map[string]engine.Stats{}
	var wg sync.WaitGroup
	slots := make(chan struct{}, 8)
	for _, id := range ids {
		wg.Add(1)
		slots <- struct{}{}
		go func() {
			defer func() { <-slots; wg.Done() }()
			if s, err := h.client.Stats(ctx, id); err == nil && !s.Read.IsZero() {
				mu.Lock()
				got[id] = s
				mu.Unlock()
			}
		}()
	}
	wg.Wait()
	c.mu.Lock()
	defer c.mu.Unlock()
	items := map[string][4]any{}
	next := map[string]reading{}
	for id, s := range got {
		next[id] = figures(s, h.prev[id])
	}
	for id, s := range got {
		r := next[id]
		// a container that uses another one's network shows that one's figures
		if o, ok := strings.CutPrefix(nets[id], "container:"); ok {
			r.up, r.down = next[o].up, next[o].down
		}
		var mem any
		if s.Memory.Usage > 0 {
			mem = memory(s)
		}
		items[id] = [4]any{r.cpuPercent, mem, r.down, r.up}
	}
	h.prev = next
	b, err := json.Marshal(map[string]any{"type": "stats", "host": h.conf.ID, "items": items})
	if err != nil {
		return
	}
	for s := range c.subs {
		if s.stats {
			c.push(s, b)
		}
	}
}

// figures works like the docker stats command: one full core is 100.
func figures(s engine.Stats, p reading) reading {
	r := reading{at: s.Read, cpu: s.CPUStats.CPUUsage.Total, sys: s.CPUStats.System, net: len(s.Networks) > 0}
	for _, n := range s.Networks {
		r.rx, r.tx = r.rx+n.Rx, r.tx+n.Tx
	}
	if p.at.IsZero() {
		return r
	}
	if r.cpu >= p.cpu && r.sys > p.sys {
		n := s.CPUStats.Online
		if n == 0 {
			n = max(1, len(s.CPUStats.CPUUsage.PerCPU))
		}
		v := float64(r.cpu-p.cpu) / float64(r.sys-p.sys) * float64(n) * 100
		r.cpuPercent = &v
	}
	if sec := r.at.Sub(p.at).Seconds(); r.net && p.net && sec > 0 && r.rx >= p.rx && r.tx >= p.tx {
		d, u := float64(r.rx-p.rx)/sec, float64(r.tx-p.tx)/sec
		r.down, r.up = &d, &u
	}
	return r
}

func memory(s engine.Stats) uint64 {
	m := s.Memory
	cache, ok := m.Stats["total_inactive_file"]
	if !ok {
		cache = m.Stats["inactive_file"]
	}
	if cache < m.Usage {
		return m.Usage - cache
	}
	return m.Usage
}
