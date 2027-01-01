// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.

// Package files reads and writes files inside the docker folder, and nowhere else.
package files

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"syscall"
	"time"
	"unicode/utf8"
)

const (
	maxSize = 1 << 20
	maxList = 2000
	keep    = 10
)

var (
	ErrPath     = errors.New("This path is not allowed.")
	ErrMissing  = errors.New("This file does not exist.")
	ErrExists   = errors.New("That name is already in use.")
	ErrLarge    = errors.New("This file is larger than 1 MB, so it is not opened here.")
	ErrBinary   = errors.New("This is not a text file, so it is not opened here.")
	ErrNotEmpty = errors.New("This folder is not empty.")
)

// Changed means the file is not the one the editor had opened.
type Changed struct{ Hash, Content string }

func (*Changed) Error() string { return "This file was changed outside Docky." }

type Entry struct {
	Name     string    `json:"name"`
	Type     string    `json:"type"` // file, dir, link, other
	Size     int64     `json:"size"`
	Modified time.Time `json:"modified"`
}

type File struct {
	Path     string    `json:"path"`
	Content  string    `json:"content"`
	Hash     string    `json:"hash"`
	EOL      string    `json:"eol"`
	Size     int64     `json:"size"`
	Modified time.Time `json:"modified"`
}

type Files struct {
	root    *os.Root
	dir     string
	history string
}

func New(dir, data string) (*Files, error) {
	r, err := os.OpenRoot(dir)
	if err != nil {
		return nil, err
	}
	return &Files{r, dir, filepath.Join(data, "history")}, nil
}

// at gives the path below the docker folder. Anything that tries to leave it is refused; os.Root
// refuses links that lead out as well.
func at(stack, p string) (string, error) {
	p = strings.TrimPrefix(p, "./")
	if stack == "" || !filepath.IsLocal(stack) || strings.ContainsRune(stack, '/') {
		return "", ErrPath
	}
	if p == "" || p == "." {
		return stack, nil
	}
	if !filepath.IsLocal(p) || strings.ContainsRune(p, 0) {
		return "", ErrPath
	}
	return path.Join(stack, p), nil
}

func plain(err error) error {
	switch {
	case err == nil:
		return nil
	case errors.Is(err, fs.ErrNotExist):
		return ErrMissing
	case errors.Is(err, fs.ErrExist):
		return ErrExists
	case errors.Is(err, syscall.ENOTEMPTY):
		return ErrNotEmpty
	case strings.Contains(err.Error(), "escapes from parent"):
		return ErrPath
	}
	var pe *fs.PathError
	if errors.As(err, &pe) {
		return errors.New(pe.Err.Error())
	}
	return err
}

func (f *Files) List(stack, p string) ([]Entry, bool, error) {
	full, err := at(stack, p)
	if err != nil {
		return nil, false, err
	}
	d, err := f.root.Open(full)
	if err != nil {
		return nil, false, plain(err)
	}
	defer d.Close()
	l, err := d.ReadDir(maxList + 1)
	if err != nil && err != io.EOF {
		return nil, false, plain(err)
	}
	more := len(l) > maxList
	if more {
		l = l[:maxList]
	}
	out := make([]Entry, 0, len(l))
	for _, e := range l {
		if strings.HasPrefix(e.Name(), ".docky-") && strings.HasSuffix(e.Name(), ".tmp") {
			continue
		}
		i, err := e.Info()
		if err != nil {
			continue
		}
		x := Entry{e.Name(), "other", i.Size(), i.ModTime()}
		switch m := i.Mode(); {
		case m.IsRegular():
			x.Type = "file"
		case m.IsDir():
			x.Type = "dir"
		case m&fs.ModeSymlink != 0:
			x.Type = "link"
			// a link to a folder inside can be opened like one
			if t, err := f.root.Stat(path.Join(full, e.Name())); err == nil && t.IsDir() {
				x.Type = "dir"
			} else if err == nil && t.Mode().IsRegular() {
				x.Type = "file"
			}
		}
		out = append(out, x)
	}
	sort.Slice(out, func(i, j int) bool {
		if (out[i].Type == "dir") != (out[j].Type == "dir") {
			return out[j].Type == "dir"
		}
		return strings.ToLower(out[i].Name) < strings.ToLower(out[j].Name)
	})
	return out, more, nil
}

func (f *Files) raw(full string) ([]byte, fs.FileInfo, error) {
	i, err := f.root.Stat(full)
	if err != nil {
		return nil, nil, plain(err)
	}
	if !i.Mode().IsRegular() {
		return nil, nil, ErrBinary
	}
	if i.Size() > maxSize {
		return nil, nil, ErrLarge
	}
	h, err := f.root.Open(full)
	if err != nil {
		return nil, nil, plain(err)
	}
	defer h.Close()
	b, err := io.ReadAll(io.LimitReader(h, maxSize+1))
	if err == nil && len(b) > maxSize {
		err = ErrLarge
	}
	return b, i, plain(err)
}

func text(b []byte) bool {
	return bytes.IndexByte(b[:min(len(b), 8192)], 0) < 0 && utf8.Valid(b)
}

func hash(b []byte) string {
	h := sha256.Sum256(b)
	return hex.EncodeToString(h[:])
}

func (f *Files) Read(stack, p string) (*File, error) {
	full, err := at(stack, p)
	if err != nil {
		return nil, err
	}
	b, i, err := f.raw(full)
	if err != nil {
		return nil, err
	}
	if !text(b) {
		return nil, ErrBinary
	}
	r := &File{Path: p, Hash: hash(b), EOL: "lf", Size: i.Size(), Modified: i.ModTime()}
	s := string(b)
	if strings.Contains(s, "\r\n") {
		r.EOL, s = "crlf", strings.ReplaceAll(s, "\r\n", "\n")
	}
	r.Content = s
	return r, nil
}

// Write replaces a file in one step, so nobody ever sees half of it. The owner and mode stay.
func (f *Files) Write(stack, p, content, was, eol string, history bool) (string, error) {
	full, err := at(stack, p)
	if err != nil {
		return "", err
	}
	if len(content) > maxSize {
		return "", ErrLarge
	}
	old, info, err := f.raw(full)
	if err != nil {
		return "", err
	}
	if h := hash(old); h != was {
		c := &Changed{Hash: h}
		if text(old) {
			c.Content = strings.ReplaceAll(string(old), "\r\n", "\n")
		}
		return "", c
	}
	if eol == "crlf" {
		content = strings.ReplaceAll(content, "\n", "\r\n")
	}
	if content == string(old) {
		return was, nil
	}
	// a link stays a link: its target is replaced
	target := full
	for range 20 {
		l, err := f.root.Readlink(target)
		if err != nil {
			break
		}
		if filepath.IsAbs(l) {
			return "", ErrPath
		}
		target = path.Join(path.Dir(target), l)
	}
	if history {
		if err := f.remember(stack, p, old); err != nil {
			return "", err
		}
	}
	if err := f.replace(target, []byte(content), info); err != nil {
		return "", plain(err)
	}
	return hash([]byte(content)), nil
}

func (f *Files) replace(target string, b []byte, like fs.FileInfo) error {
	r := make([]byte, 6)
	rand.Read(r)
	tmp := path.Join(path.Dir(target), ".docky-"+hex.EncodeToString(r)+".tmp")
	h, err := f.root.OpenFile(tmp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	_, err = h.Write(b)
	mode := fs.FileMode(0o644)
	uid, gid := -1, -1
	if like != nil {
		mode = like.Mode().Perm()
		if s, ok := like.Sys().(*syscall.Stat_t); ok {
			uid, gid = int(s.Uid), int(s.Gid)
		}
	} else if d, e := f.root.Stat(path.Dir(target)); e == nil {
		if s, ok := d.Sys().(*syscall.Stat_t); ok {
			uid, gid = int(s.Uid), int(s.Gid)
		}
	}
	if os.Geteuid() == 0 {
		err = errors.Join(err, h.Chown(uid, gid))
	}
	err = errors.Join(err, h.Chmod(mode), h.Sync(), h.Close())
	if err == nil {
		err = f.root.Rename(tmp, target)
	}
	if err != nil {
		f.root.Remove(tmp)
	}
	return err
}

// Create makes a file or a folder, with the folders above it.
func (f *Files) Create(stack, p, kind, content string) error {
	full, err := at(stack, p)
	if err != nil || full == stack {
		return ErrPath
	}
	if _, err := f.root.Lstat(full); err == nil {
		return ErrExists
	}
	if kind == "dir" {
		return f.mkdirs(full)
	}
	if err := f.mkdirs(path.Dir(full)); err != nil {
		return err
	}
	return plain(f.replace(full, []byte(content), nil))
}

func (f *Files) mkdirs(full string) error {
	up := ""
	for _, part := range strings.Split(full, "/") {
		parent := up
		up = path.Join(up, part)
		if err := f.root.Mkdir(up, 0o755); err != nil {
			if !errors.Is(err, fs.ErrExist) {
				return plain(err)
			}
			continue
		}
		if d, err := f.root.Stat(cmp(parent)); err == nil && os.Geteuid() == 0 {
			if s, ok := d.Sys().(*syscall.Stat_t); ok {
				f.root.Chown(up, int(s.Uid), int(s.Gid))
			}
		}
	}
	return nil
}

func cmp(p string) string {
	if p == "" {
		return "."
	}
	return p
}

// MakeStack makes a new folder with a compose file.
func (f *Files) MakeStack(name, content string) error {
	if !filepath.IsLocal(name) {
		return ErrPath
	}
	if err := f.root.Mkdir(name, 0o755); err != nil {
		return plain(err)
	}
	if d, err := f.root.Stat("."); err == nil && os.Geteuid() == 0 {
		if s, ok := d.Sys().(*syscall.Stat_t); ok {
			f.root.Chown(name, int(s.Uid), int(s.Gid))
		}
	}
	return plain(f.replace(path.Join(name, "compose.yml"), []byte(content), nil))
}

func (f *Files) Rename(stack, from, to string) error {
	a, err1 := at(stack, from)
	b, err2 := at(stack, to)
	if err1 != nil || err2 != nil || a == stack || b == stack {
		return ErrPath
	}
	if _, err := f.root.Lstat(a); err != nil {
		return plain(err)
	}
	if _, err := f.root.Lstat(b); err == nil {
		return ErrExists
	}
	if err := f.mkdirs(path.Dir(b)); err != nil {
		return err
	}
	return plain(f.root.Rename(a, b))
}

// Delete removes a file, a link (not what it points to) or a folder.
func (f *Files) Delete(stack, p string, recursive bool) error {
	full, err := at(stack, p)
	if err != nil || full == stack {
		return ErrPath
	}
	if _, err := f.root.Lstat(full); err != nil {
		return plain(err)
	}
	if recursive {
		return plain(f.root.RemoveAll(full))
	}
	return plain(f.root.Remove(full))
}

// DeleteStack erases a stack folder and its history.
func (f *Files) DeleteStack(stack string) error {
	full, err := at(stack, "")
	if err != nil {
		return err
	}
	if i, err := f.root.Lstat(full); err != nil {
		return plain(err)
	} else if i.Mode()&fs.ModeSymlink != 0 {
		return plain(f.root.Remove(full))
	}
	if err := f.root.RemoveAll(full); err != nil {
		return plain(err)
	}
	return os.RemoveAll(filepath.Join(f.history, stack))
}

// Clean removes temporary files a crash may have left.
func (f *Files) Clean() {
	for _, pat := range []string{"*/.docky-*.tmp", "*/*/.docky-*.tmp"} {
		l, _ := fs.Glob(f.root.FS(), pat)
		for _, p := range l {
			f.root.Remove(p)
		}
	}
}

// ---- history of compose files ----

type Version struct {
	ID string    `json:"id"`
	At time.Time `json:"at"`
}

const stamp = "20060102T150405.000"

func (f *Files) remember(stack, p string, b []byte) error {
	dir := filepath.Join(f.history, stack, filepath.Base(p))
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	l := f.Versions(stack, p)
	if len(l) > 0 {
		if last, err := os.ReadFile(filepath.Join(dir, l[0].ID)); err == nil && bytes.Equal(last, b) {
			return nil
		}
	}
	if err := os.WriteFile(filepath.Join(dir, time.Now().UTC().Format(stamp)), b, 0o600); err != nil {
		return err
	}
	for i := keep - 1; i < len(l); i++ {
		os.Remove(filepath.Join(dir, l[i].ID))
	}
	return nil
}

// Versions lists what was kept of a compose file, newest first.
func (f *Files) Versions(stack, p string) []Version {
	out := []Version{}
	if _, err := at(stack, p); err != nil {
		return out
	}
	l, _ := os.ReadDir(filepath.Join(f.history, stack, filepath.Base(p)))
	for i := len(l) - 1; i >= 0; i-- {
		if t, err := time.Parse(stamp, l[i].Name()); err == nil {
			out = append(out, Version{l[i].Name(), t})
		}
	}
	return out
}

func (f *Files) Version(stack, p, id string) (string, error) {
	if _, err := time.Parse(stamp, id); err != nil {
		return "", ErrPath
	}
	if _, err := at(stack, p); err != nil {
		return "", err
	}
	b, err := os.ReadFile(filepath.Join(f.history, stack, filepath.Base(p), id))
	return strings.ReplaceAll(string(b), "\r\n", "\n"), plain(err)
}
