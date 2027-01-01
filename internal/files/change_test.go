// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.

package files

import (
	"errors"
	"os"
	"strings"
	"testing"
)

func TestChangeAndUndo(t *testing.T) {
	f, dir, out := setup(t)
	has := func(p, want string) {
		t.Helper()
		b, err := os.ReadFile(dir + "/web/" + p)
		if want == "" && err == nil || want != "" && string(b) != want {
			t.Errorf("%s: %q %v, want %q", p, b, err, want)
		}
	}
	gone := func(p string) {
		t.Helper()
		if _, err := os.Lstat(dir + "/web/" + p); err == nil {
			t.Errorf("%s is there", p)
		}
	}
	ok := func(d Done, err error) Done {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
		return d
	}
	up := func(p, s string, replace bool) (Done, error) {
		return f.Upload("web", p, strings.NewReader(s), int64(len(s)), replace, false)
	}

	// into new folders, and back
	d := ok(up("a/b/c.bin", "\x00one", false))
	if d.Made != "a" {
		t.Error(d)
	}
	has("a/b/c.bin", "\x00one")
	b := ok(f.Bin("web", "a/b/c.bin", d.Made))
	gone("a")
	ok(f.Restore("web", b.Trash, "a/b/c.bin", false))
	has("a/b/c.bin", "\x00one")
	if _, err := f.Restore("web", b.Trash, "z", false); err != ErrGone {
		t.Error(err)
	}

	// replace, and back
	if _, err := up("a/b/c.bin", "two", false); err != ErrExists {
		t.Error(err)
	}
	d = ok(up("a/b/c.bin", "two", true))
	has("a/b/c.bin", "two")
	d = ok(f.Restore("web", d.Trash, "a/b/c.bin", true))
	has("a/b/c.bin", "\x00one")
	ok(f.Restore("web", d.Trash, "a/b/c.bin", true))
	has("a/b/c.bin", "two")

	// half an upload leaves nothing
	if _, err := f.Upload("web", "n/half", strings.NewReader("12"), 5, false, false); err == nil {
		t.Error("half")
	}
	gone("n")

	// move, copy
	d = ok(f.Move("web", "a", "m/n/a", false, ""))
	has("m/n/a/b/c.bin", "two")
	ok(f.Move("web", "m/n/a", "a", false, d.Made))
	gone("m")
	if _, err := f.Move("web", "a", "a/b/a", false, ""); err != ErrInside {
		t.Error(err)
	}
	ok(f.Copy("web", "a", "copy"))
	has("copy/b/c.bin", "two")
	ok(up("conf/x", "x", false))
	if _, err := f.Move("web", "a", "conf", true, ""); err != ErrExists {
		t.Error("replaced a folder", err)
	}
	has("conf/x", "x")

	// never outside
	for _, p := range []string{"../../outside/new", out + "/new", "abs/new", "../other/new", ""} {
		_, e1 := up(p, "x", true)
		_, e2 := f.Move("web", "conf/x", p, true, "")
		_, e3 := f.Copy("web", "conf/x", p)
		if e1 == nil || e2 == nil || e3 == nil {
			t.Errorf("%q: %v %v %v", p, e1, e2, e3)
		}
	}
	if _, err := f.Bin("web", "abs/secret", ""); err == nil {
		t.Error("deleted outside")
	}
	if _, err := f.Restore("web", "../../web/conf", "y", false); !errors.Is(err, ErrPath) {
		t.Error(err)
	}
	if l, _ := os.ReadDir(out); len(l) != 1 {
		t.Error(l)
	}
	ok(f.Bin("web", "abs", "")) // the link, not what it points to
	f.Clean()
	if _, err := os.Stat(out + "/secret"); err != nil {
		t.Error(err)
	}
	if _, err := os.Stat(dir + "/" + bin); err == nil {
		t.Error("the bin is still there")
	}
}
