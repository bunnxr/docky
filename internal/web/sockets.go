// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.

package web

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"sync"
	"time"

	"github.com/coder/websocket"

	"github.com/bunnxr/docky/internal/auth"
	"github.com/bunnxr/docky/internal/engine"
)

// open upgrades a request. The library refuses other sites: Origin has to match Host.
func (s *Server) upgrade(w http.ResponseWriter, r *http.Request) (*websocket.Conn, context.Context, func()) {
	// a plain deadline would close a quiet socket
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{CompressionMode: websocket.CompressionDisabled, Subprotocols: []string{auth.Protocol}})
	if err != nil {
		return nil, nil, nil
	}
	ctx, end := s.follow(r)
	me := s.auth.Session(r)
	s.auth.Renew(me)
	go func() {
		t := time.NewTicker(30 * time.Second)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				if errors.Is(context.Cause(ctx), errEnded) {
					conn.Close(4401, "login needed")
				}
				return
			case <-t.C:
				s.auth.Renew(me)
				p, stop := context.WithTimeout(ctx, 10*time.Second)
				err := conn.Ping(p)
				stop()
				if err != nil {
					conn.CloseNow()
					return
				}
			}
		}
	}()
	return conn, ctx, end
}

func put(ctx context.Context, c *websocket.Conn, t websocket.MessageType, b []byte) error {
	ctx, stop := context.WithTimeout(ctx, 20*time.Second)
	defer stop()
	return c.Write(ctx, t, b)
}

func putJSON(ctx context.Context, c *websocket.Conn, v any) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	return put(ctx, c, websocket.MessageText, b)
}

func (s *Server) live(w http.ResponseWriter, r *http.Request) {
	conn, ctx, end := s.upgrade(w, r)
	if conn == nil {
		return
	}
	defer end()
	defer conn.CloseNow()
	rev, err := strconv.Atoi(r.URL.Query().Get("rev"))
	if err != nil {
		rev = -1
	}
	sub := s.core.Subscribe(r.URL.Query().Get("boot"), rev)
	defer s.core.Unsubscribe(sub)
	ctx, stop := context.WithCancel(ctx)
	go func() {
		defer stop()
		for {
			_, b, err := conn.Read(ctx)
			if err != nil {
				return
			}
			var m struct {
				Stats bool `json:"stats"`
			}
			if json.Unmarshal(b, &m) == nil {
				s.core.Watch(sub, m.Stats)
			}
		}
	}()
	for {
		select {
		case <-ctx.Done():
			conn.Close(websocket.StatusNormalClosure, "")
			return
		case b, ok := <-sub.C:
			if !ok { // too slow; it connects again and gets the state
				conn.Close(websocket.StatusTryAgainLater, "")
				return
			}
			if put(ctx, conn, websocket.MessageText, b) != nil {
				return
			}
		}
	}
}

func (s *Server) logs(w http.ResponseWriter, r *http.Request) {
	conn, ctx, end := s.upgrade(w, r)
	if conn == nil {
		return
	}
	defer end()
	defer conn.CloseNow()
	v, cl, err := s.core.Container(r.PathValue("h"), r.PathValue("c"))
	if err != nil {
		conn.Close(4404, err.Error())
		return
	}
	ctx = conn.CloseRead(ctx)
	q := url.Values{"follow": {"1"}, "tail": {"500"}}
	if since := r.URL.Query().Get("since"); since != "" {
		if t, err := time.Parse(time.RFC3339Nano, since); err == nil {
			q.Set("since", stamp(t))
			q.Set("tail", "5000")
		}
	}
	body, err := cl.Logs(ctx, v.ID, q)
	if err != nil {
		conn.Close(websocket.StatusInternalError, cut(err.Error()))
		return
	}
	defer body.Close()
	go func() { <-ctx.Done(); body.Close() }()
	var mu sync.Mutex
	var batch []engine.Line
	var timer *time.Timer
	flush := func() error { // needs the lock
		if len(batch) == 0 {
			return nil
		}
		err := putJSON(ctx, conn, map[string]any{"type": "lines", "lines": batch})
		batch = nil
		return err
	}
	err = engine.ReadLogs(body, v.TTY(), func(l engine.Line) error {
		mu.Lock()
		defer mu.Unlock()
		batch = append(batch, l)
		if len(batch) >= 500 {
			return flush()
		}
		if len(batch) == 1 {
			timer = time.AfterFunc(50*time.Millisecond, func() { mu.Lock(); defer mu.Unlock(); flush() })
		}
		return nil
	})
	if timer != nil {
		timer.Stop()
	}
	mu.Lock()
	flush()
	mu.Unlock()
	if ctx.Err() == nil && (err == nil || errors.Is(err, io.EOF)) {
		putJSON(ctx, conn, map[string]string{"type": "end"})
	}
	conn.Close(websocket.StatusNormalClosure, "")
}

// a close reason has room for 123 bytes
func cut(s string) string {
	if len(s) > 120 {
		return s[:120]
	}
	return s
}

func (s *Server) shell(w http.ResponseWriter, r *http.Request) {
	conn, ctx, end := s.upgrade(w, r)
	if conn == nil {
		return
	}
	defer end()
	defer conn.CloseNow()
	conn.SetReadLimit(1 << 20)
	say := func(m string) {
		putJSON(ctx, conn, map[string]string{"type": "error", "message": m})
		conn.Close(websocket.StatusNormalClosure, "")
	}
	v, cl, err := s.core.Container(r.PathValue("h"), r.PathValue("c"))
	if err != nil {
		conn.Close(4404, err.Error())
		return
	}
	num := func(k string, d int) int {
		n, err := strconv.Atoi(r.URL.Query().Get(k))
		if err != nil || n < 2 || n > 1000 {
			return d
		}
		return n
	}
	cols, rows := num("cols", 80), num("rows", 24)
	cmd := []string{"/bin/sh", "-c", "command -v bash >/dev/null 2>&1 && exec bash; exec sh"}
	if r.URL.Query().Get("sh") == "sh" {
		cmd = []string{"/bin/sh"}
	}
	id, st, err := cl.Exec(ctx, v.ID, r.URL.Query().Get("user"), cmd, cols, rows)
	if err != nil {
		say(err.Error())
		return
	}
	defer func() {
		// Docker has no call to end a shell: interrupt what runs, then close its input
		st.SetWriteDeadline(time.Now().Add(time.Second))
		st.Write([]byte{3, 4})
		time.Sleep(50 * time.Millisecond)
		st.Close()
	}()
	cl.ResizeExec(ctx, id, cols, rows)
	ctx, stop := context.WithCancel(ctx)
	defer stop()
	go func() {
		defer stop()
		defer st.SetReadDeadline(time.Now())
		for {
			t, b, err := conn.Read(ctx)
			if err != nil {
				return
			}
			if t == websocket.MessageBinary {
				if _, err := st.Write(b); err != nil {
					return
				}
				continue
			}
			var m struct{ Cols, Rows int }
			if json.Unmarshal(b, &m) == nil && m.Cols > 1 && m.Rows > 1 && m.Cols <= 1000 && m.Rows <= 1000 {
				cl.ResizeExec(ctx, id, m.Cols, m.Rows)
			}
		}
	}()
	buf := make([]byte, 32<<10)
	out := false
	for {
		n, err := st.Read(buf)
		if n > 0 {
			out = true
			if put(ctx, conn, websocket.MessageBinary, buf[:n]) != nil {
				return
			}
		}
		if err != nil {
			break
		}
	}
	if ctx.Err() != nil {
		return
	}
	code, _ := cl.ExecCode(ctx, id)
	if (code == 126 || code == 127) && out {
		putJSON(ctx, conn, map[string]any{"type": "error", "message": "This image has no shell."})
	} else {
		putJSON(ctx, conn, map[string]any{"type": "exit", "code": code})
	}
	conn.Close(websocket.StatusNormalClosure, "")
}
