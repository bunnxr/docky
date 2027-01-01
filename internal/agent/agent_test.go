// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.

package agent

import (
	"context"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/coder/websocket"
)

func main2(t *testing.T, key string, got chan<- string) string {
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c, err := websocket.Accept(w, r, nil)
		if err != nil {
			return
		}
		defer c.CloseNow()
		y, err := Accept(r.Context(), websocket.NetConn(r.Context(), c, websocket.MessageBinary), key)
		if err != nil {
			got <- "refused"
			return
		}
		defer y.Close()
		h := &http.Client{Transport: &http.Transport{DialContext: func(context.Context, string, string) (net.Conn, error) { return y.Open() }}}
		a, err := h.Get("http://agent/")
		if err != nil {
			got <- "refused"
			return
		}
		b, _ := io.ReadAll(a.Body)
		got <- string(b)
	}))
	t.Cleanup(s.Close)
	return s.URL
}

func TestAgent(t *testing.T) {
	h := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { io.WriteString(w, "hello") })
	for _, x := range []struct{ main, agent, want string }{{"a", "a", "hello"}, {"a", "b", "refused"}} {
		got := make(chan string, 9)
		ctx, stop := context.WithCancel(t.Context())
		// the first address answers nothing, the second is tried then
		go Run(ctx, []string{"http://127.0.0.1:1", main2(t, x.main, got)}, "id", x.agent, h)
		select {
		case g := <-got:
			if g != x.want {
				t.Errorf("main %s, agent %s: %s", x.main, x.agent, g)
			}
		case <-time.After(8 * time.Second):
			t.Error("nothing came")
		}
		stop()
	}
}
