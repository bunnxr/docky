// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.

package core

import (
	"context"
	"encoding/json"
	"log"
	"maps"
	"net"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/coder/websocket"
	"github.com/hashicorp/yamux"

	"github.com/bunnxr/docky/internal/agent"
	"github.com/bunnxr/docky/internal/store"
)

// An agent is a whole Docky without pages. It sends its state, which becomes part of this one's, and takes
// the same requests (internal/web/agents.go). Its stacks and jobs are called host~name here.

const Sep = "~" // not possible in the name of a folder or a job

type wire struct {
	s    *yamux.Session
	http *http.Transport
	ask  chan struct{} // the pages may want the figures now, or not any more
}

// HasAgent tells if an agent with this ID may connect.
func (c *Core) HasAgent(id string) bool { return c.agentKey(id) != "" }

func (c *Core) agentKey(id string) (key string) {
	c.Store.View(func(d *store.Data) {
		for _, h := range d.Hosts {
			if h.ID == id && h.Kind == "agent" {
				key = h.Key
			}
		}
	})
	return key
}

// AgentKey is what the agent's compose file needs.
func (c *Core) AgentKey(id string) (string, error) {
	k := c.agentKey(id)
	if k == "" {
		return "", fail("not_found", "This agent is not in the list.")
	}
	return id + "." + k, nil
}

// Agent is the way to send requests to an agent. ok is false when the host is no agent.
func (c *Core) Agent(id string) (t *http.Transport, ok bool, err error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	h := c.hosts[id]
	if h == nil || h.conf.Kind != "agent" {
		return nil, false, nil
	}
	if h.wire == nil {
		return nil, true, fail("host_down", "%s is not connected. Check that its agent is running.", h.conf.Name)
	}
	return h.wire.http, true, nil
}

// Agents are the ones that are connected.
func (c *Core) Agents() []string {
	c.mu.Lock()
	defer c.mu.Unlock()
	var l []string
	for id, h := range c.hosts {
		if h.wire != nil {
			l = append(l, id)
		}
	}
	return l
}

// Attach serves one connection of an agent until it ends.
func (c *Core) Attach(ctx context.Context, id string, conn net.Conn, from string) {
	defer conn.Close()
	s, err := agent.Accept(ctx, conn, c.agentKey(id))
	if err != nil {
		return // not our agent
	}
	defer s.Close()
	w := &wire{s: s, ask: make(chan struct{}, 1), http: &http.Transport{DisableCompression: true, IdleConnTimeout: 30 * time.Second,
		DialContext: func(context.Context, string, string) (net.Conn, error) { return s.Open() }}}
	defer w.http.CloseIdleConnections()
	quick, stop := context.WithTimeout(ctx, 15*time.Second)
	live, _, err := websocket.Dial(quick, "http://agent/api/live", &websocket.DialOptions{HTTPClient: &http.Client{Transport: w.http}})
	stop()
	if err != nil {
		return
	}
	defer live.CloseNow()
	live.SetReadLimit(64 << 20)
	c.mu.Lock()
	h := c.hosts[id]
	c.mu.Unlock()
	if h == nil {
		return
	}
	ctx, end := context.WithCancel(ctx)
	defer end()
	defer context.AfterFunc(h.ctx, end)() // removed from the list
	defer context.AfterFunc(ctx, func() { s.Close() })()
	why := "The agent is not connected"
	first := true
	for {
		_, b, err := live.Read(ctx)
		if err != nil {
			break
		}
		var m news
		if json.Unmarshal(b, &m) != nil {
			continue
		}
		if m.Type == "stats" {
			c.figures(b)
			continue
		}
		c.mu.Lock()
		if first { // the newest connection counts
			if m.State == nil {
				c.mu.Unlock()
				break
			}
			if h.wire != nil {
				h.wire.s.Close()
			}
			h.wire, first = w, false
			go c.figuresWanted(ctx, w, live)
		}
		if h.wire != w {
			c.mu.Unlock()
			return
		}
		h.take(m, from)
		twin := ""
		for _, o := range c.hosts {
			if o != h && o.engineID != "" && o.engineID == h.engineID {
				twin = o.conf.Name
			}
		}
		if twin != "" {
			h.far, h.engineID = State{}, ""
			why = "This is the same Docker as " + twin + ". Remove one of the two"
			c.mu.Unlock()
			break
		}
		c.changed()
		c.mu.Unlock()
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if h.wire == w {
		h.wire, h.state, h.err = nil, "down", why
		for id, j := range h.far.Jobs { // nobody tells how they end
			if j.FinishedAt == nil {
				delete(h.far.Jobs, id)
			}
		}
		c.changed()
		if c.ctx.Err() == nil && h.ctx.Err() == nil {
			log.Printf("%s: %s", h.conf.Name, why)
		}
	}
}

// news is a message of the live connection, see sendNow.
type news struct {
	Type       string
	State      *State
	Hosts      map[string]Host
	Stacks     map[string]Stack
	Containers map[string]Container
	Jobs       map[string]Job
	App        *App
	Removed    map[string][]string
}

// take brings what is known of an agent up to date. Needs the lock.
func (h *host) take(m news, from string) {
	if m.State != nil {
		h.far = *m.State
	}
	f := &h.far
	maps.Copy(f.Hosts, m.Hosts)
	maps.Copy(f.Stacks, m.Stacks)
	maps.Copy(f.Containers, m.Containers)
	maps.Copy(f.Jobs, m.Jobs)
	if m.App != nil {
		f.App = *m.App
	}
	for kind, ids := range m.Removed {
		for _, id := range ids {
			switch kind {
			case "hosts":
				delete(f.Hosts, id)
			case "stacks":
				delete(f.Stacks, id)
			case "containers":
				delete(f.Containers, id)
			case "jobs":
				delete(f.Jobs, id)
			}
		}
	}
	l := f.Hosts["local"]
	h.state, h.err, h.engine, h.engineID, h.cpus, h.mem, h.ip = l.State, l.Error, l.Engine, l.EngineID, l.CPUs, l.MemTotal, cmpOr(l.IP, from)
}

// addFar puts what an agent has into the state.
func (h *host) addFar(s *State) {
	id := h.conf.ID + Sep
	for _, v := range h.far.Containers {
		v.Host = h.conf.ID
		if v.Stack != "" {
			v.Stack = id + v.Stack
		}
		s.Containers[h.conf.ID+"/"+v.ID] = v
	}
	for k, v := range h.far.Stacks {
		v.ID = id + k
		s.Stacks[v.ID] = v
	}
	for _, j := range h.far.Jobs {
		j = j.At(h.conf.ID)
		s.Jobs[j.ID] = j
	}
}

// At gives a job of an agent the names it has here.
func (j Job) At(host string) Job {
	j.ID = host + Sep + j.ID
	j.Items = slices.Clone(j.Items)
	for i, x := range j.Items {
		y := *x
		y.Stack = host + Sep + y.Stack
		j.Items[i] = &y
	}
	return j
}

func (h *host) note() string {
	var l []string
	for _, n := range h.far.App.Notices {
		if n.Severity == "error" {
			l = append(l, n.Message)
		}
	}
	return strings.Join(l, " ")
}

// figures passes an agent's figures on to the pages that want them.
func (c *Core) figures(b []byte) {
	c.mu.Lock()
	defer c.mu.Unlock()
	for s := range c.subs {
		if s.stats {
			c.push(s, b)
		}
	}
}

// figuresWanted tells an agent when a page is looking, so it reads nothing otherwise.
func (c *Core) figuresWanted(ctx context.Context, w *wire, live *websocket.Conn) {
	for had := false; ; {
		if on := c.watched(); on != had {
			had = on
			b, _ := json.Marshal(map[string]bool{"stats": on})
			t, stop := context.WithTimeout(ctx, 20*time.Second)
			err := live.Write(t, websocket.MessageText, b)
			stop()
			if err != nil {
				return
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-w.ask:
		}
	}
}

// askAgents lets each one look again at who is watching. Needs the lock.
func (c *Core) askAgents() {
	for _, h := range c.hosts {
		if h.wire != nil {
			select {
			case h.wire.ask <- struct{}{}:
			default:
			}
		}
	}
}
