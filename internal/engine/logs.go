// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.

package engine

import (
	"bufio"
	"encoding/binary"
	"io"
	"strings"
)

// Line is [time, "o" or "e", text].
type Line [3]string

const maxLine = 16 << 10

// ReadLogs splits a log stream into lines. With a TTY the stream is plain, without
// one it comes in frames with a header that says stdout or stderr.
func ReadLogs(r io.Reader, tty bool, f func(Line) error) error {
	br := bufio.NewReaderSize(r, 32<<10)
	if tty {
		p := part{kind: "o", f: f}
		buf := make([]byte, 16<<10)
		for {
			n, err := br.Read(buf)
			if e := p.write(buf[:n]); e != nil {
				return e
			}
			if err != nil {
				return p.end(err)
			}
		}
	}
	parts := [2]part{{kind: "o", f: f}, {kind: "e", f: f}}
	var head [8]byte
	buf := make([]byte, 16<<10)
	for {
		if _, err := io.ReadFull(br, head[:]); err != nil {
			for i := range parts {
				if e := parts[i].end(nil); e != nil {
					return e
				}
			}
			return err
		}
		p := &parts[0]
		if head[0] == 2 {
			p = &parts[1]
		}
		for left := int(binary.BigEndian.Uint32(head[4:])); left > 0; {
			n, err := br.Read(buf[:min(left, len(buf))])
			left -= n
			if e := p.write(buf[:n]); e != nil {
				return e
			}
			if err != nil {
				return err
			}
		}
	}
}

// part collects one of the two streams until a line is complete.
type part struct {
	kind string
	f    func(Line) error
	buf  []byte
	cut  bool
}

func (p *part) write(b []byte) error {
	for len(b) > 0 {
		i := -1
		for k, c := range b {
			if c == '\n' {
				i = k
				break
			}
		}
		chunk := b
		if i >= 0 {
			chunk = b[:i]
		}
		if room := maxLine - len(p.buf); len(chunk) > room {
			p.buf, p.cut = append(p.buf, chunk[:max(room, 0)]...), true
		} else {
			p.buf = append(p.buf, chunk...)
		}
		if i < 0 {
			return nil
		}
		if err := p.flush(); err != nil {
			return err
		}
		b = b[i+1:]
	}
	return nil
}

func (p *part) end(err error) error {
	if len(p.buf) > 0 {
		if e := p.flush(); e != nil {
			return e
		}
	}
	return err
}

func (p *part) flush() error {
	s := strings.ToValidUTF8(strings.TrimSuffix(string(p.buf), "\r"), "\uFFFD")
	if p.cut {
		s += " [cut, the line is longer than 16 KB]"
	}
	p.buf, p.cut = p.buf[:0], false
	at, text, _ := strings.Cut(s, " ")
	return p.f(Line{at, p.kind, text})
}
