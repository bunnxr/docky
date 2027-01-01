// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.

package leftover

import (
	"strings"
	"testing"
)

func TestRead(t *testing.T) {
	id := strings.Repeat("a1", 32)
	f := Read("log " + id + " 12\nleases 9\nlease " + id + " 34\nlease pull-1 5\nlog ../x 7\n")
	if f.Logs[id] != 12 || len(f.Logs) != 1 || f.Leases[id] != 34 || len(f.Leases) != 1 {
		t.Errorf("%+v", f)
	}
	if Read("log "+id+" 12").Leases != nil {
		t.Error("no leases is not the same as not asked")
	}
}

func TestFields(t *testing.T) {
	n := 0
	if err := fields(append(str(1, "abc"), 2<<3, 1), func(k int, v uint64, s []byte) error {
		if k == 1 && string(s) == "abc" || k == 2 && v == 1 {
			n++
		}
		return nil
	}); err != nil || n != 2 {
		t.Error(n, err)
	}
	for _, bad := range []string{"\x0a\xff", "\x0a\x05ab", "\x0f", "\x08"} {
		if fields([]byte(bad), func(int, uint64, []byte) error { return nil }) == nil {
			t.Errorf("%q", bad)
		}
	}
}
