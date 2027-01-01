// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.

package core

import (
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/fsnotify/fsnotify"

	"github.com/bunnxr/docky/internal/compose"
	"github.com/bunnxr/docky/internal/store"
)

type stack struct {
	id     string
	key    string
	res    compose.Result
	edited int
}

// watchStacks keeps the list of stack folders in step with the disk.
func (c *Core) watchStacks() {
	w, err := fsnotify.NewWatcher()
	if err == nil {
		w.Add(c.Dir) // before looking, so that nothing is missed in between
	}
	c.scan(w)
	if err != nil {
		c.Notice("watch", "warning", "Docky cannot watch the docker folder, so changes made outside Docky show after a restart.")
		return
	}
	defer w.Close()
	var timer *time.Timer
	due := make(chan struct{}, 1)
	touched := map[string]bool{}
	for {
		select {
		case <-c.ctx.Done():
			return
		case e, ok := <-w.Events:
			if !ok {
				return
			}
			if e.Op == fsnotify.Chmod || strings.Contains(filepath.Base(e.Name), ".docky-") {
				continue
			}
			if rel, err := filepath.Rel(c.Dir, e.Name); err == nil {
				touched[strings.Split(rel, string(filepath.Separator))[0]] = true
			}
			if timer == nil {
				timer = time.AfterFunc(200*time.Millisecond, func() { due <- struct{}{} })
			}
		case <-due:
			timer = nil
			c.mu.Lock()
			for id := range touched {
				if st := c.stacks[id]; st != nil {
					st.edited++
				}
			}
			c.changed()
			c.mu.Unlock()
			touched = map[string]bool{}
			c.scan(w)
		case <-w.Errors:
			c.scan(w)
		}
	}
}

// Rescan looks at the docker folder again.
func (c *Core) Rescan() {
	if c.Files != nil {
		c.scan(nil)
	}
}

func (c *Core) scan(w *fsnotify.Watcher) {
	l, err := os.ReadDir(c.Dir)
	if err != nil {
		return
	}
	seen := map[string]bool{}
	var check []string
	for _, e := range l {
		id := e.Name()
		dir := filepath.Join(c.Dir, id)
		if strings.HasPrefix(id, ".") || !isDir(e, dir) {
			continue
		}
		if w != nil {
			w.Add(dir) // adding twice is fine
		}
		f, _ := compose.Find(dir)
		if f == "" {
			continue
		}
		seen[id] = true
		key := compose.Key(dir)
		c.mu.Lock()
		old := c.stacks[id]
		c.mu.Unlock()
		if old != nil && old.key == key {
			continue
		}
		if old == nil {
			q := compose.Quick(dir)
			c.mu.Lock()
			c.stacks[id] = &stack{id: id, key: key, res: q}
			c.mu.Unlock()
		}
		check = append(check, id)
	}
	c.mu.Lock()
	for id := range c.stacks {
		if !seen[id] {
			delete(c.stacks, id)
		}
	}
	c.changed()
	c.mu.Unlock()
	// the real answer comes from Compose, two at a time
	slots := make(chan struct{}, 2)
	for _, id := range check {
		slots <- struct{}{}
		go func() { defer func() { <-slots }(); c.check(id) }()
	}
	for range 2 {
		slots <- struct{}{}
	}
}

func (c *Core) check(id string) {
	dir := filepath.Join(c.Dir, id)
	key := compose.Key(dir)
	r := compose.Check(c.ctx, dir, "", nil)
	if len(r.Services) == 0 {
		// a broken file still shows what it seems to have
		q := compose.Quick(dir)
		r.Services = q.Services
		if r.Project == "" {
			r.Project = q.Project
		}
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if st := c.stacks[id]; st != nil {
		st.key, st.res = key, r
		c.changed()
	}
}

func isDir(e fs.DirEntry, dir string) bool {
	if e.IsDir() {
		return true
	}
	if e.Type()&fs.ModeSymlink == 0 {
		return false
	}
	i, err := os.Stat(dir)
	return err == nil && i.IsDir()
}

var stackName = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{0,62}$`)

func (c *Core) ready() error {
	if c.Files == nil {
		return fail("bad_request", "The docker folder %s is not there.", c.Dir)
	}
	return nil
}

// Validate checks a text as the compose file of a stack, or of one that does not exist yet.
func (c *Core) Validate(id, name, content string) (compose.Result, error) {
	if err := c.ready(); err != nil {
		return compose.Result{}, err
	}
	dir := filepath.Join(c.Dir, id)
	if id == "" || !filepath.IsLocal(id) || strings.Contains(id, "/") {
		return compose.Result{}, fail("bad_request", "Give the folder a name.")
	}
	if name == "" {
		name = "compose.yml"
	}
	if !compose.IsFile(name) {
		return compose.Result{}, fail("bad_path", "This is not a compose file.")
	}
	if _, err := os.Stat(dir); err != nil {
		dir = c.Dir // Compose needs a folder that exists
	}
	r := compose.Check(c.ctx, dir, name, []byte(content))
	c.mu.Lock()
	if h := c.hosts["local"]; h != nil {
		if st := c.stacks[id]; st != nil {
			r.Project = st.res.Project
		}
		r.Problems = append(r.Problems, clashes(h, r)...)
	}
	c.mu.Unlock()
	return r, nil
}

// Create makes a new stack folder.
func (c *Core) Create(id, content string) error {
	if !stackName.MatchString(id) {
		return fail("bad_request", "Lower case letters, numbers and dashes only.")
	}
	r, err := c.Validate(id, "", content)
	if err != nil {
		return err
	}
	if !r.Valid {
		return invalid(r)
	}
	if err := c.Files.MakeStack(id, content); err != nil {
		return err
	}
	c.scan(nil)
	return nil
}

func invalid(r compose.Result) error {
	m := "The compose file is not valid."
	for _, p := range r.Problems {
		if p.Severity == "error" {
			m = p.Message
			break
		}
	}
	return &Error{Code: "invalid_compose", Message: m, Details: map[string]any{"problems": r.Problems}}
}

// Save writes a file of a stack. A compose file has to be valid.
func (c *Core) Save(id, path, content, hash, eol string) (string, []compose.Problem, error) {
	if err := c.ready(); err != nil {
		return "", nil, err
	}
	problems := []compose.Problem{}
	isC := compose.IsFile(path)
	if isC {
		r, err := c.Validate(id, path, content)
		if err != nil {
			return "", nil, err
		}
		if !r.Valid {
			return "", nil, invalid(r)
		}
		problems = append(problems, r.Problems...)
	}
	h, err := c.Files.Write(id, path, content, hash, eol, isC)
	if err != nil {
		return "", nil, err
	}
	if isC || path == ".env" {
		c.scan(nil)
	}
	return h, problems, nil
}

// DeleteStack erases the folder of a stack that has no containers.
func (c *Core) DeleteStack(id, confirm string) error {
	if err := c.ready(); err != nil {
		return err
	}
	s := c.Snapshot()
	st, ok := s.Stacks[id]
	if !ok {
		return fail("not_found", "This stack does not exist.")
	}
	if confirm != id {
		return fail("bad_request", "The name does not match.")
	}
	if st.Protected {
		return fail("protected", "This is the folder Docky runs from.")
	}
	for _, v := range s.Containers {
		if v.Stack == id {
			return fail("in_use", "Delete its containers first.")
		}
		if v.Host == "local" {
			for _, m := range v.mounts {
				if within(filepath.Join(c.Dir, id), m.source) {
					return fail("in_use", "%s uses files in this folder.", v.Name)
				}
			}
		}
	}
	if m := mountIn(filepath.Join(c.Dir, id)); m != "" {
		return fail("in_use", "Another disk or share is mounted at %s. Unmount it first, or what is on it would be erased too.", m)
	}
	c.mu.Lock()
	busy := c.locks[id]
	c.mu.Unlock()
	if busy {
		return fail("busy", "Docky is still working on %s.", id)
	}
	if err := c.Files.DeleteStack(id); err != nil {
		return err
	}
	c.Store.Update(func(d *store.Data) { d.Undo = without(d.Undo, id) })
	c.scan(nil)
	return nil
}

func within(dir, p string) bool { return p == dir || strings.HasPrefix(p, dir+"/") }

// mountIn finds a disk or share that is mounted in a folder.
func mountIn(dir string) string {
	if d, err := filepath.EvalSymlinks(dir); err == nil {
		dir = d
	}
	b, _ := os.ReadFile("/proc/self/mountinfo")
	for _, l := range strings.Split(string(b), "\n") {
		if w := strings.Fields(l); len(w) > 4 {
			if p := strings.NewReplacer(`\040`, " ", `\134`, `\`).Replace(w[4]); within(dir, p) {
				return p
			}
		}
	}
	return ""
}

func without[V any](m map[string]V, k string) map[string]V {
	n := make(map[string]V, len(m))
	for a, b := range m {
		if a != k {
			n[a] = b
		}
	}
	return n
}
