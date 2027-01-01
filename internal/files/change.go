// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.

package files

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

// What is deleted or replaced goes into a bin for an hour, so that it can be put back.
const (
	bin     = ".docky-trash" // in the docker folder: moving there takes no time and no space
	binTime = time.Hour
)

var (
	ErrGone   = errors.New("It is too late to undo this. Deleted files are kept for an hour.")
	ErrInside = errors.New("A folder cannot go into itself.")
)

// Done says what it takes to undo a change.
type Done struct {
	Trash string `json:"trash,omitempty"` // where the replaced or deleted one is
	Made  string `json:"made,omitempty"`  // the first folder that had to be made
}

func random() string {
	r := make([]byte, 8)
	rand.Read(r)
	return hex.EncodeToString(r)
}

// shift moves something, also to another disk.
func (f *Files) shift(a, b string) error {
	err := f.root.Rename(a, b)
	if !errors.Is(err, syscall.EXDEV) {
		return err
	}
	if err := f.copyAll(a, b); err != nil {
		f.root.RemoveAll(b)
		return err
	}
	return f.root.RemoveAll(a)
}

func (f *Files) toBin(full string) (string, error) {
	id := random()
	if err := f.root.Mkdir(bin, 0o700); err != nil && !errors.Is(err, fs.ErrExist) {
		return "", plain(err)
	}
	if err := f.root.Mkdir(path.Join(bin, id), 0o700); err != nil {
		return "", plain(err)
	}
	if err := f.shift(full, path.Join(bin, id, "x")); err != nil {
		f.emptyBin(id)
		return "", plain(err)
	}
	time.AfterFunc(binTime, func() { f.emptyBin(id) })
	return id, nil
}

func (f *Files) emptyBin(id string) {
	f.root.RemoveAll(path.Join(bin, id))
	f.root.Remove(bin) // only works when it is empty
}

// place makes room for something at p: the folders above it, and the old one goes into the bin.
func (f *Files) place(stack, full string, replace bool) (d Done, err error) {
	if i, err := f.root.Lstat(full); err == nil {
		if !replace || i.IsDir() {
			return d, ErrExists
		}
		d.Trash, err = f.toBin(full)
		return d, err
	}
	up := path.Dir(full)
	for p := up; p != stack && p != "."; p = path.Dir(p) {
		if _, err := f.root.Lstat(p); err == nil {
			break
		}
		d.Made = strings.TrimPrefix(p, stack+"/")
	}
	return d, f.mkdirs(up)
}

// takeBack undoes place when the rest did not work.
func (f *Files) takeBack(stack, full string, d Done) {
	if d.Trash != "" {
		f.root.Rename(path.Join(bin, d.Trash, "x"), full)
		f.emptyBin(d.Trash)
	}
	f.prune(stack, full, d.Made)
}

// prune removes empty folders above a path, up to and including top.
func (f *Files) prune(stack, full, top string) {
	t, err := at(stack, top)
	if err != nil || top == "" || t == stack {
		return
	}
	for p := path.Dir(full); p == t || strings.HasPrefix(p, t+"/"); p = path.Dir(p) {
		if f.root.Remove(p) != nil {
			return
		}
	}
}

func (f *Files) two(stack, from, to string) (a, b string, err error) {
	a, err1 := at(stack, from)
	b, err2 := at(stack, to)
	if err1 != nil || err2 != nil || a == stack || b == stack {
		return "", "", ErrPath
	}
	if _, err := f.root.Lstat(a); err != nil {
		return "", "", plain(err)
	}
	if strings.HasPrefix(b, a+"/") {
		return "", "", ErrInside
	}
	if a == b {
		return "", "", ErrExists
	}
	return a, b, nil
}

// Move moves or renames. Folders that were made for it before (prune) go when they are empty.
func (f *Files) Move(stack, from, to string, replace bool, prune string) (Done, error) {
	a, b, err := f.two(stack, from, to)
	if err != nil {
		return Done{}, err
	}
	d, err := f.place(stack, b, replace)
	if err == nil {
		err = plain(f.shift(a, b))
	}
	if err != nil {
		f.takeBack(stack, b, d)
		return Done{}, err
	}
	f.prune(stack, a, prune)
	return d, nil
}

func (f *Files) Copy(stack, from, to string) (Done, error) {
	a, b, err := f.two(stack, from, to)
	if err != nil {
		return Done{}, err
	}
	d, err := f.place(stack, b, false)
	if err != nil {
		return Done{}, err
	}
	if err := f.copyAll(a, b); err != nil {
		f.root.RemoveAll(b)
		f.takeBack(stack, b, d)
		return Done{}, plain(err)
	}
	return d, nil
}

// copyAll keeps owners, modes and links. Sockets and devices are left out.
func (f *Files) copyAll(a, b string) error {
	i, err := f.root.Lstat(a)
	if err != nil {
		return err
	}
	own := func() {
		if s, ok := i.Sys().(*syscall.Stat_t); ok && os.Geteuid() == 0 {
			f.root.Lchown(b, int(s.Uid), int(s.Gid))
		}
	}
	switch m := i.Mode(); {
	case m&fs.ModeSymlink != 0:
		l, err := f.root.Readlink(a)
		if err != nil {
			return err
		}
		err = f.root.Symlink(l, b)
		own()
		return err
	case m.IsDir():
		if err := f.root.Mkdir(b, 0o700); err != nil {
			return err
		}
		h, err := f.root.Open(a)
		if err != nil {
			return err
		}
		names, err := h.Readdirnames(-1)
		h.Close()
		if err != nil {
			return err
		}
		for _, n := range names {
			if err := f.copyAll(path.Join(a, n), path.Join(b, n)); err != nil {
				return err
			}
		}
		own()
		return f.root.Chmod(b, m.Perm())
	case m.IsRegular():
		r, err := f.root.Open(a)
		if err != nil {
			return err
		}
		defer r.Close()
		w, err := f.root.OpenFile(b, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
		if err != nil {
			return err
		}
		_, err = io.Copy(w, r)
		if err = errors.Join(err, w.Close()); err != nil {
			return err
		}
		own()
		return f.root.Chmod(b, m.Perm())
	}
	return nil
}

// Bin deletes something, for an hour in a way that can be undone.
func (f *Files) Bin(stack, p, prune string) (Done, error) {
	full, err := at(stack, p)
	if err != nil || full == stack {
		return Done{}, ErrPath
	}
	if _, err := f.root.Lstat(full); err != nil {
		return Done{}, plain(err)
	}
	id, err := f.toBin(full)
	if err != nil {
		return Done{}, err
	}
	f.prune(stack, full, prune)
	return Done{Trash: id}, nil
}

// Restore puts something from the bin back.
func (f *Files) Restore(stack, id, p string, replace bool) (Done, error) {
	full, err := at(stack, p)
	if err != nil || full == stack {
		return Done{}, ErrPath
	}
	if b, err := hex.DecodeString(id); err != nil || len(b) != 8 {
		return Done{}, ErrPath
	}
	old := path.Join(bin, id, "x")
	if _, err := f.root.Lstat(old); err != nil {
		return Done{}, ErrGone
	}
	d, err := f.place(stack, full, replace)
	if err == nil {
		err = plain(f.shift(old, full))
	}
	if err != nil {
		f.takeBack(stack, full, d)
		return Done{}, err
	}
	f.emptyBin(id)
	return d, nil
}

// Upload writes a file of any kind and size. It appears only when it is complete.
func (f *Files) Upload(stack, p string, r io.Reader, size int64, replace, history bool) (Done, error) {
	full, err := at(stack, p)
	if err != nil || full == stack {
		return Done{}, ErrPath
	}
	var like fs.FileInfo
	if i, err := f.root.Lstat(full); err == nil {
		if !replace || !i.Mode().IsRegular() {
			return Done{}, ErrExists
		}
		like = i
	}
	up := path.Dir(full)
	d := Done{}
	if like == nil {
		if d, err = f.place(stack, full, false); err != nil {
			return Done{}, err
		}
	}
	tmp := path.Join(up, ".docky-"+random()+".tmp")
	h, err := f.root.OpenFile(tmp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		f.takeBack(stack, full, d)
		return Done{}, plain(err)
	}
	n, err := io.Copy(h, r)
	if err == nil && size >= 0 && n != size {
		err = io.ErrUnexpectedEOF
	}
	mode := fs.FileMode(0o644)
	who := like
	if like != nil {
		mode = like.Mode().Perm()
	} else {
		who, _ = f.root.Stat(up)
	}
	if who != nil && os.Geteuid() == 0 {
		if s, ok := who.Sys().(*syscall.Stat_t); ok {
			err = errors.Join(err, h.Chown(int(s.Uid), int(s.Gid)))
		}
	}
	err = errors.Join(err, h.Chmod(mode), h.Close())
	if err == nil && history && like != nil {
		if old, _, e := f.raw(full); e == nil {
			err = f.remember(stack, p, old)
		}
	}
	if err == nil && like != nil {
		d.Trash, err = f.toBin(full)
	}
	if err == nil {
		err = f.root.Rename(tmp, full)
	}
	if err != nil {
		f.root.Remove(tmp)
		f.takeBack(stack, full, d)
		return Done{}, plain(err)
	}
	return d, nil
}

// Path is where a file of a stack is on the disk.
func (f *Files) Path(stack, p string) string { return filepath.Join(f.dir, stack, p) }
