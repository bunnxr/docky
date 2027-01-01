// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.

package files

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

// setup makes base/docker (the docker folder) and base/outside, which must never be touched.
func setup(t *testing.T) (f *Files, dir, outside string) {
	base := t.TempDir()
	dir, outside = filepath.Join(base, "docker"), filepath.Join(base, "outside")
	os.MkdirAll(dir+"/web/conf", 0o755)
	os.MkdirAll(outside, 0o755)
	os.WriteFile(outside+"/secret", []byte("secret"), 0o600)
	os.WriteFile(dir+"/web/compose.yml", []byte("a\r\nb\r\n"), 0o640)
	os.Symlink(outside, dir+"/web/abs")
	os.Symlink("../../outside/secret", dir+"/web/up")
	os.Symlink("compose.yml", dir+"/web/inner")
	f, err := New(dir, filepath.Join(base, "data"))
	if err != nil {
		t.Fatal(err)
	}
	return f, dir, outside
}

func TestNothingOutsideTheFolder(t *testing.T) {
	f, _, out := setup(t)
	for _, p := range []string{"../../outside/secret", out + "/secret", "abs/secret", "conf/../../../outside/secret", "a\x00b"} {
		if x, err := f.Read("web", p); err == nil {
			t.Errorf("read %q: %q", p, x.Content)
		}
		if _, err := f.Write("web", p, "x", "", "", false); err == nil {
			t.Errorf("wrote %q", p)
		}
		if _, err := f.MakeDir("web", p+"2"); err == nil {
			t.Errorf("created %q", p)
		}
		if _, err := f.Move("web", "compose.yml", p+"3", false, ""); err == nil {
			t.Errorf("moved to %q", p)
		}
		if _, err := f.Bin("web", p, ""); err == nil {
			t.Errorf("deleted %q", p)
		}
	}
	if _, err := f.Read("web", "up"); err == nil {
		t.Error("read through a link")
	}
	for _, s := range []string{"../outside", ".", ""} {
		if _, err := f.Read(s, "secret"); err == nil {
			t.Errorf("read in stack %q", s)
		}
	}
	// deleting a link leaves what it points to
	if _, err := f.Bin("web", "abs", ""); err != nil {
		t.Error(err)
	}
	if b, _ := os.ReadFile(out + "/secret"); string(b) != "secret" {
		t.Error("the file outside changed")
	}
	if l, _ := os.ReadDir(out); len(l) != 1 {
		t.Error("something was made outside")
	}
}

func TestSave(t *testing.T) {
	f, d, _ := setup(t)
	x, err := f.Read("web", "compose.yml")
	if err != nil || x.Content != "a\nb\n" || x.EOL != "crlf" {
		t.Fatalf("%+v %v", x, err)
	}
	h, err := f.Write("web", "compose.yml", "c\nd\n", x.Hash, x.EOL, true)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := os.ReadFile(d + "/web/compose.yml")
	i, _ := os.Stat(d + "/web/compose.yml")
	if string(b) != "c\r\nd\r\n" || i.Mode().Perm() != 0o640 {
		t.Errorf("%q %v", b, i.Mode())
	}
	var ch *Changed
	if _, err := f.Write("web", "compose.yml", "e", x.Hash, "lf", true); !errors.As(err, &ch) || ch.Hash != h {
		t.Errorf("saved over a newer version: %v", err)
	}
	v := f.Versions("web", "compose.yml")
	if len(v) != 1 {
		t.Fatal(v)
	}
	if s, err := f.Version("web", "compose.yml", v[0].ID); err != nil || s != "a\nb\n" {
		t.Errorf("%q %v", s, err)
	}
	if _, err := f.Version("web", "compose.yml", "../../../docky.json"); err == nil {
		t.Error("a version outside the history")
	}
	// a link inside the folder stays a link
	if x, err = f.Read("web", "inner"); err != nil {
		t.Fatal(err)
	}
	if _, err := f.Write("web", "inner", "new\n", x.Hash, "lf", false); err != nil {
		t.Error(err)
	}
	if l, _ := os.Lstat(d + "/web/inner"); l.Mode()&os.ModeSymlink == 0 {
		t.Error("the link was replaced by a file")
	}
}

func TestBinaryAndLarge(t *testing.T) {
	f, d, _ := setup(t)
	os.WriteFile(d+"/web/bin", []byte{1, 0, 2}, 0o644)
	os.WriteFile(d+"/web/big", make([]byte, maxSize+1), 0o644)
	if _, err := f.Read("web", "bin"); !errors.Is(err, ErrBinary) {
		t.Error(err)
	}
	if _, err := f.Read("web", "big"); !errors.Is(err, ErrLarge) {
		t.Error(err)
	}
}
