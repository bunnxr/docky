// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.

package core

import (
	"context"
	"errors"
	"log"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"syscall"
	"time"

	"github.com/bunnxr/docky/internal/engine"
	"github.com/bunnxr/docky/internal/leftover"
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

type DiskItem struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Stack string `json:"stack,omitempty"` // the stack a volume was made for
	Size  int64  `json:"size"`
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
	Unused     []DiskItem      `json:"unused"` // volumes no container has
	Leases     *Usage          `json:"leases"` // left by containers that are gone; null when not known
	Logs       *Usage          `json:"logs"`   // null when not known
	LogItems   []DiskItem      `json:"logItems"`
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
	var left leftover.Found
	asked := make(chan error, 1)
	go func() {
		var err error
		left, err = c.leftovers(ctx, hostID)
		asked <- err
	}()
	d, err := cl.Disk(ctx)
	if err != nil {
		return nil, fail("docker_error", "%s", err.Error())
	}
	s := c.Snapshot()
	out := &Disk{At: time.Now(), ImageItems: []DiskImage{}, Stopped: []DiskContainer{}, Unused: []DiskItem{}, LogItems: []DiskItem{}}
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
		if v.Labels[engine.HelperLabel] != "" {
			continue
		}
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
		if v.UsageData != nil && v.UsageData.RefCount == 0 {
			n := max(0, v.UsageData.Size)
			out.Volumes.Reclaimable += n
			out.Unused = append(out.Unused, DiskItem{v.Name, v.Name, v.Labels["com.docker.compose.project"], n})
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
	sort.Slice(out.Unused, func(i, j int) bool { return out.Unused[i].Size > out.Unused[j].Size })
	if err := <-asked; err == nil && hostID == "local" {
		out.Logs = &Usage{}
		for id, n := range left.Logs {
			if v := s.Containers[hostID+"/"+id]; v.ID != "" {
				out.LogItems = append(out.LogItems, DiskItem{id, v.Name, "", n})
				out.Logs.Count++
				out.Logs.Size += n
			}
		}
		out.Logs.Reclaimable = out.Logs.Size
		sort.Slice(out.LogItems, func(i, j int) bool { return out.LogItems[i].Size > out.LogItems[j].Size })
		if left.Leases != nil {
			out.Leases = &Usage{Count: len(left.Leases)}
			for _, n := range left.Leases {
				out.Leases.Size += n
			}
			out.Leases.Reclaimable = out.Leases.Size
		}
	} else if err != nil {
		log.Printf("Container logs and leftovers could not be looked up: %v", err)
	}
	return out, nil
}

type Cleaned struct {
	Ref   string `json:"ref"`
	Error string `json:"error,omitempty"`
}

// leftovers asks a helper container for leases and logs. Leases whose container still exists are left out.
// Only on this machine: other hosts do not have Docky's image.
func (c *Core) leftovers(ctx context.Context, hostID string) (f leftover.Found, err error) {
	if hostID != "local" || findSelf() == "" {
		return f, errNotHere
	}
	out, err := c.helper(ctx, "scan")
	if err != nil {
		return f, err
	}
	f = leftover.Read(out)
	cl, err := c.Client(hostID)
	if err != nil {
		return f, err
	}
	l, err := cl.Containers(ctx) // after the scan: without a full answer every lease would look left over
	if err != nil {
		return leftover.Found{}, err
	}
	for _, v := range l {
		delete(f.Leases, v.ID)
	}
	return f, nil
}

var errNotHere = errors.New("only on this machine, and when Docky runs in a container")

func (c *Core) helper(ctx context.Context, args ...string) (string, error) {
	cl, err := c.Client("local")
	if err != nil {
		return "", err
	}
	self, err := cl.Inspect(ctx, findSelf())
	if err != nil {
		return "", err
	}
	info, err := cl.Info(ctx)
	if err != nil {
		return "", err
	}
	logs := [2]string{info.Root + "/containers", leftover.Logs}
	cmd := append([]string{"helper"}, args...)
	// containerd as a service of its own, or started by Docker, or none
	for _, sock := range []string{"/run/containerd/containerd.sock", "/run/docker/containerd/containerd.sock", ""} {
		binds := [][2]string{logs}
		if sock != "" {
			binds = append(binds, [2]string{sock, leftover.Socket})
		}
		out, err := cl.Run(ctx, self.Image, binds, cmd...)
		if err == nil || sock == "" || !strings.Contains(err.Error(), sock) {
			return out, err
		}
	}
	return "", nil
}

// Junk is what CleanUp deletes.
type Junk struct {
	Images, Containers, Volumes, Logs []string
	BuildCache, Leases                bool
}

// CleanUp deletes exactly what was sent, without force. What came into use meanwhile stays.
func (c *Core) CleanUp(ctx context.Context, hostID string, j Junk) ([]Cleaned, error) {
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
	for _, id := range j.Containers {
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
	for _, r := range j.Images {
		add(r, cl.RemoveImage(ctx, r))
	}
	for _, n := range j.Volumes {
		add(n, cl.RemoveVolume(ctx, n))
	}
	if j.BuildCache {
		add("build cache", cl.PruneBuildCache(ctx))
	}
	var args []string
	if j.Leases {
		f, err := c.leftovers(ctx, hostID) // asked again: what came back meanwhile stays
		if err != nil {
			add("leftovers", err)
		}
		for id := range f.Leases {
			args = append(args, "lease", id)
		}
	}
	for _, id := range j.Logs {
		if _, _, err := c.Container(hostID, id); err == nil && hostID == "local" {
			args = append(args, "log", id)
		}
	}
	if len(args) > 0 {
		out, err := c.helper(ctx, args...)
		if err == nil && out != "" {
			err = errors.New(out)
		}
		add("leftovers and logs", err)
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
