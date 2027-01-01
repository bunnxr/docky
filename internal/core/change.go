// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.

package core

import (
	"io"
	"path"

	"github.com/bunnxr/docky/internal/compose"
	"github.com/bunnxr/docky/internal/files"
)

// keeps refuses to move or delete what a stack cannot do without: its compose file, and what a running container has mounted.
func (c *Core) keeps(id, p string) error {
	if err := c.ready(); err != nil {
		return err
	}
	s := c.Snapshot()
	p = path.Clean(p)
	if p == s.Stacks[id].File {
		return fail("bad_path", "The compose file keeps its name and place.")
	}
	full := c.Files.Path(id, p)
	for _, v := range s.Containers {
		if v.Host != "local" || v.State == "exited" || v.State == "created" {
			continue
		}
		for _, m := range v.mounts {
			if within(full, m.source) {
				return fail("in_use", "%s is using %s. Stop it first.", v.Name, p)
			}
		}
	}
	if m := mountIn(full); m != "" {
		return fail("in_use", "Another disk or share is mounted at %s.", m)
	}
	return nil
}

func (c *Core) MoveFile(id, from, to string, replace bool, prune string) (files.Done, error) {
	if err := c.keeps(id, from); err != nil {
		return files.Done{}, err
	}
	if replace {
		if err := c.keeps(id, to); err != nil {
			return files.Done{}, err
		}
	}
	d, err := c.Files.Move(id, from, to, replace, prune)
	return d, c.seen(err, from, to)
}

func (c *Core) BinFile(id, p, prune string) (files.Done, error) {
	if err := c.keeps(id, p); err != nil {
		return files.Done{}, err
	}
	d, err := c.Files.Bin(id, p, prune)
	return d, c.seen(err, p)
}

func (c *Core) Upload(id, p string, r io.Reader, size int64, replace bool) (files.Done, error) {
	if err := c.ready(); err != nil {
		return files.Done{}, err
	}
	d, err := c.Files.Upload(id, p, r, size, replace, compose.IsFile(p))
	return d, c.seen(err, p)
}

func (c *Core) CopyFile(id, from, to string) (files.Done, error) {
	if err := c.ready(); err != nil {
		return files.Done{}, err
	}
	d, err := c.Files.Copy(id, from, to)
	return d, c.seen(err, to)
}

func (c *Core) RestoreFile(id, trash, p string, replace bool) (files.Done, error) {
	d, err := c.Files.Restore(id, trash, p, replace)
	return d, c.seen(err, p)
}

// seen reads the stacks again when a file that Compose reads was changed.
func (c *Core) seen(err error, l ...string) error {
	for _, p := range l {
		if err == nil && (compose.IsFile(p) || p == ".env") {
			c.scan(nil)
			break
		}
	}
	return err
}
