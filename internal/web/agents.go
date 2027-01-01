// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.

package web

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strings"
	"sync"

	"github.com/coder/websocket"

	"github.com/bunnxr/docky/internal/auth"
	"github.com/bunnxr/docky/internal/core"
	"github.com/bunnxr/docky/internal/store"
)

// NewAgent serves the same requests as New, without pages and login. Only the main Docky can reach it.
func NewAgent(c *core.Core, st *store.Store) http.Handler {
	s := &Server{core: c, store: st, open: map[string]map[*link]bool{}}
	s.auth = auth.New(st, s.end)
	m := http.NewServeMux()
	s.routes(m)
	return m
}

// attach is where agents connect. They prove that they have the key inside the connection.
func (s *Server) attach(w http.ResponseWriter, r *http.Request) {
	id := r.URL.Query().Get("id")
	if !s.core.HasAgent(id) {
		problem(w, http.StatusGone, "not_found", "There is no such agent.", nil)
		return
	}
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{CompressionMode: websocket.CompressionDisabled})
	if err != nil {
		return
	}
	defer conn.CloseNow()
	s.core.Attach(r.Context(), id, websocket.NetConn(r.Context(), conn, websocket.MessageBinary), hostName(r.RemoteAddr))
}

// forward sends requests for something on an agent there, with the name it has on that machine.
func (s *Server) forward(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := strings.Split(r.URL.Path, "/") // "", api, hosts, ID, ...
		host := ""
		switch {
		case len(p) > 4 && p[2] == "hosts" && p[4] != "agent":
			host, p[3] = p[3], "local"
		case len(p) > 3 && (p[2] == "stacks" || p[2] == "jobs") && strings.Contains(p[3], core.Sep):
			host, p[3], _ = strings.Cut(p[3], core.Sep)
		case r.Method == "POST" && len(p) == 3 && (p[2] == "stacks" || p[2] == "validate"):
			host = r.URL.Query().Get("host")
		}
		if host == "" || host == "local" {
			next.ServeHTTP(w, r)
			return
		}
		t, ok, err := s.core.Agent(host)
		if err != nil {
			refuse(w, err)
			return
		}
		if !ok {
			next.ServeHTTP(w, r)
			return
		}
		ctx, end := s.follow(r) // logs and shells end with the login
		defer end()
		proxy := httputil.ReverseProxy{Transport: t, FlushInterval: -1, ErrorLog: quiet,
			Rewrite: func(x *httputil.ProxyRequest) {
				x.Out.URL = &url.URL{Scheme: "http", Host: "agent", Path: strings.Join(p, "/"), RawQuery: r.URL.RawQuery}
				x.Out.Header.Del(auth.Header)
				x.Out.Header.Del("Cookie")
				if x.Out.Header.Get("Sec-WebSocket-Protocol") != "" { // the key is in there
					x.Out.Header.Set("Sec-WebSocket-Protocol", auth.Protocol)
				}
			},
			ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
				if r.Context().Err() == nil {
					problem(w, 502, "host_down", "The agent did not answer.", nil)
				}
			}}
		proxy.ServeHTTP(w, r.WithContext(ctx))
	})
}

// call sends one request to an agent and reads the answer.
func (s *Server) call(ctx context.Context, host, path string, in any) (int, []byte, error) {
	t, ok, err := s.core.Agent(host)
	if err != nil || !ok {
		return 0, nil, err
	}
	b, err := json.Marshal(in)
	if err != nil {
		return 0, nil, err
	}
	r, err := http.NewRequestWithContext(ctx, "POST", "http://agent/api/"+path, bytes.NewReader(b))
	if err != nil {
		return 0, nil, err
	}
	r.Header.Set("Content-Type", "application/json")
	a, err := t.RoundTrip(r)
	if err != nil {
		return 0, nil, err
	}
	defer a.Body.Close()
	b, err = io.ReadAll(io.LimitReader(a.Body, 4<<20))
	return a.StatusCode, b, err
}

type jobItem struct {
	Stack    string   `json:"stack"`
	Services []string `json:"services"`
}

// jobs starts a job on each machine that has one of the stacks. The answer is the first of them.
func (s *Server) jobs(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Action string    `json:"action"`
		Items  []jobItem `json:"items"`
	}
	if !read(w, r, &in) {
		return
	}
	var order []string
	by := map[string][]jobItem{}
	for _, x := range in.Items {
		host := ""
		if h, name, ok := strings.Cut(x.Stack, core.Sep); ok {
			host, x.Stack = h, name
		}
		if by[host] == nil {
			order = append(order, host)
		}
		by[host] = append(by[host], x)
	}
	if len(order) == 0 {
		order = []string{""}
	}
	var first *core.Job
	for _, host := range order {
		var j core.Job
		if host == "" {
			var l []core.Item
			for _, x := range by[host] {
				l = append(l, core.Item{Stack: x.Stack, Services: x.Services})
			}
			v, err := s.core.AddJob(in.Action, l)
			if err != nil {
				refuse(w, err)
				return
			}
			j = v
		} else {
			code, b, err := s.call(r.Context(), host, "jobs", map[string]any{"action": in.Action, "items": by[host]})
			if err != nil {
				refuse(w, err)
				return
			}
			if code == 0 {
				problem(w, 404, "not_found", "This stack does not exist.", nil)
				return
			}
			if code != 202 || json.Unmarshal(b, &j) != nil {
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(code)
				w.Write(b)
				return
			}
			j = j.At(host)
		}
		if first == nil {
			first = &j
		}
	}
	send(w, 202, first)
}

func (s *Server) checkUpdates(w http.ResponseWriter, r *http.Request) {
	ctx := away(r)
	var wg sync.WaitGroup
	for _, h := range s.core.Agents() {
		wg.Go(func() { s.call(ctx, h, "updates/check", nil) })
	}
	s.core.CheckUpdates(ctx)
	wg.Wait()
	send(w, 204, nil)
}
