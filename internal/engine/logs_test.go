// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.

package engine

import (
	"bytes"
	"encoding/binary"
	"io"
	"testing"
	"testing/iotest"
)

func frame(k byte, s string) []byte {
	h := make([]byte, 8)
	h[0] = k
	binary.BigEndian.PutUint32(h[4:], uint32(len(s)))
	return append(h, s...)
}

func TestReadLogs(t *testing.T) {
	ts := "2026-01-01T00:00:00.000000001Z "
	in := append(frame(1, ts+"one\n"), frame(2, ts+"two\n")...)
	in = append(in, frame(1, ts+"three\n")...)
	var got []Line
	// one byte at a time: the data may be cut anywhere
	if err := ReadLogs(iotest.OneByteReader(bytes.NewReader(in)), false, func(l Line) error { got = append(got, l); return nil }); err != nil && err != io.EOF {
		t.Fatal(err)
	}
	if len(got) != 3 || got[0][1] != "o" || got[0][2] != "one" || got[1][1] != "e" || got[2][2] != "three" {
		t.Fatalf("%q", got)
	}
}
