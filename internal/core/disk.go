package core

import (
	"context"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"syscall"
	"time"

	"github.com/bunnxr/docky/internal/engine"
	"github.com/bunnxr/docky/internal/store"
)

type Usage struct {
	Count       int   `json:"count"`
	Size        int64 `json:"size"`
	Reclaimable int64 `json:"reclaimable"`
}

type Free struct {
	Path  string `json:"path"`
	Total uint64 `json:"total"`
	Free  uint64 `json:"free"`
}

type DiskImage struct {
	ID      string   `json:"id"`
	Refs    []string `json:"refs"`
	Size    int64    `json:"size"`
	Created int64    `json:"created"`
	UsedBy  []string `json:"usedBy"`
	Stacks  []string `json:"stacks"` // inactive stacks that name it
	Undo    string   `json:"undo,omitempty"`
}

type DiskContainer struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Size  int64  `json:"size"`
	State string `json:"state"`
}

type Disk struct {
	At         time.Time       `json:"at"`
	Free       []Free          `json:"free"`
	Images     Usage           `json:"images"`
	Containers Usage           `json:"containers"`
	Volumes    Usage           `json:"volumes"`
	Cache      Usage           `json:"cache"`
	ImageItems []DiskImage     `json:"imageItems"`
	Stopped    []DiskContainer `json:"stopped"`
}

func statfs(path string) (Free, uint64, bool) {
	var s syscall.Statfs_t
	if syscall.Statfs(path, &s) != nil || s.Blocks == 0 {
		return Free{}, 0, false
	}
	b := uint64(s.Bsize)
	id := uint64(0)
	if i, err := os.Stat(path); err == nil {
		if t, ok := i.Sys().(*syscall.Stat_t); ok {
			id = t.Dev
		}
	}
	return Free{path, s.Blocks * b, s.Bavail * b}, id, true
}

// Disk asks Docker what it uses. That can take a while, so only the Disk page asks.
func (c *Core) Disk(ctx context.Context, hostID string) (*Disk, error) {
	cl, err := c.Client(hostID)
	if err != nil {
		return nil, err
	}
	ctx, stop := context.WithTimeout(ctx, 2*time.Minute)
	defer stop()
	d, err := cl.Disk(ctx)
	if err != nil {
		return nil, fail("docker_error", "%s", err.Error())
	}
	s := c.Snapshot()
	out := &Disk{At: time.Now(), ImageItems: []DiskImage{}, Stopped: []DiskContainer{}}
	used := map[string][]string{}
	for _, v := range s.Containers {
		if v.Host == hostID {
			n := v.Name
			if v.Service != "" && v.Project != "" {
				n = v.Project
				if v.Service != v.Project {
					n += " / " + v.Service
				}
			}
			used[v.ImageID] = append(used[v.ImageID], n)
		}
	}
	undo := map[string]string{}
	wanted := map[string][]string{}
	if hostID == "local" {
		active := map[string]bool{}
		for _, v := range s.Containers {
			if v.Host == "local" {
				active[v.Stack] = true
			}
		}
		for id, st := range s.Stacks {
			if st.Undo != nil {
				for _, i := range st.Undo.Images {
					undo[i] = id
				}
			}
			if !active[id] {
				for _, v := range st.Services {
					if r, t := splitRef(v.Image); r != "" {
						wanted[r+":"+t] = append(wanted[r+":"+t], id)
					}
				}
			}
		}
		out.Free = []Free{}
		f, a, ok := statfs("/")
		if ok {
			out.Free = append(out.Free, f)
		}
		if g, b, ok2 := statfs(c.Dir); ok2 && (!ok || a != b && (g.Total != f.Total || g.Free != f.Free)) {
			out.Free = append(out.Free, g)
		}
	}
	for _, i := range d.Images {
		x := DiskImage{ID: i.ID, Refs: []string{}, Size: i.Size, Created: i.Created, UsedBy: used[i.ID], Undo: undo[i.ID], Stacks: []string{}}
		for _, t := range i.RepoTags {
			if t != "<none>:<none>" {
				x.Refs = append(x.Refs, t)
				x.Stacks = append(x.Stacks, wanted[t]...)
			}
		}
		if x.UsedBy == nil {
			x.UsedBy = []string{}
			n := i.Size
			if i.SharedSize > 0 {
				n -= i.SharedSize
			}
			out.Images.Reclaimable += n
		}
		sort.Strings(x.UsedBy)
		out.ImageItems = append(out.ImageItems, x)
	}
	out.Images.Count, out.Images.Size = len(d.Images), d.LayersSize
	sort.Slice(out.ImageItems, func(i, j int) bool { return out.ImageItems[i].Size > out.ImageItems[j].Size })
	for _, v := range d.Containers {
		out.Containers.Count++
		out.Containers.Size += v.SizeRw
		if v.State == "exited" || v.State == "created" || v.State == "dead" {
			n := v.ID[:12]
			if len(v.Names) > 0 {
				n = strings.TrimPrefix(v.Names[0], "/")
			}
			out.Stopped = append(out.Stopped, DiskContainer{v.ID, n, v.SizeRw, v.State})
			out.Containers.Reclaimable += v.SizeRw
		}
	}
	for _, v := range d.Volumes {
		out.Volumes.Count++
		if v.UsageData != nil && v.UsageData.Size > 0 {
			out.Volumes.Size += v.UsageData.Size
		}
	}
	for _, v := range d.BuildCache {
		out.Cache.Count++
		if !v.Shared {
			out.Cache.Size += v.Size
			if !v.InUse {
				out.Cache.Reclaimable += v.Size
			}
		}
	}
	return out, nil
}

type Cleaned struct {
	Ref   string `json:"ref"`
	Error string `json:"error,omitempty"`
}

// CleanUp deletes exactly what was sent, without force. What came into use meanwhile stays.
func (c *Core) CleanUp(ctx context.Context, hostID string, images, containers []string, cache bool) ([]Cleaned, error) {
	cl, err := c.Client(hostID)
	if err != nil {
		return nil, err
	}
	out := []Cleaned{}
	add := func(ref string, err error) {
		x := Cleaned{Ref: ref}
		if err != nil && engine.Status(err) != 404 {
			x.Error = err.Error()
		}
		out = append(out, x)
	}
	for _, id := range containers {
		v, _, err := c.Container(hostID, id)
		if err != nil {
			continue
		}
		if v.Protected {
			add(v.Name, fail("protected", "This is Docky itself."))
			continue
		}
		add(v.Name, cl.Remove(ctx, id, false))
	}
	for _, r := range images {
		add(r, cl.RemoveImage(ctx, r))
	}
	if cache {
		add("build cache", cl.PruneBuildCache(ctx))
	}
	c.mu.Lock()
	h := c.hosts[hostID]
	c.mu.Unlock()
	if h != nil {
		c.readImages(ctx, h)
	}
	return out, nil
}

// ---- hosts and folders for the page ----

// ForgetUndo drops the undo of stacks whose folder is gone.
func (c *Core) ForgetUndo() {
	c.Store.Update(func(d *store.Data) {
		for id := range d.Undo {
			if _, err := os.Stat(filepath.Join(c.Dir, id)); err != nil {
				d.Undo = without(d.Undo, id)
			}
		}
	})
}
