// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.

package core

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/bunnxr/docky/internal/agent"
	"github.com/bunnxr/docky/internal/engine"
	"github.com/bunnxr/docky/internal/store"
)

type host struct {
	n      int
	conf   store.Host
	client *engine.Client // not for an agent
	ctx    context.Context
	cancel context.CancelFunc

	// only for an agent
	wire *wire
	far  State
	ip   string

	state, err, engine, engineID string
	cpus                         int
	mem                          int64
	containers                   map[string]*Container
	images                       map[string]*engine.Image
	prev                         map[string]reading
}

func (h *host) view() Host {
	v := Host{ID: h.conf.ID, Name: h.conf.Name, Kind: h.conf.Kind, Address: h.conf.Address, TLS: h.conf.TLS,
		State: h.state, Error: h.err, Engine: h.engine, CPUs: h.cpus, MemTotal: h.mem, EngineID: h.engineID}
	switch {
	case h.conf.Kind == "agent":
		v.IP, v.Dir, v.Version, v.Note = h.ip, h.far.App.Dir, h.far.App.Version, h.note()
	case h.conf.Kind == "tcp":
		if u, err := url.Parse(h.conf.Address); err == nil {
			v.IP = u.Hostname()
		}
	default:
		v.IP = localIP()
	}
	return v
}

func (c *Core) tlsFiles(id string) *engine.TLS {
	rd := func(n string) []byte {
		b, _ := os.ReadFile(filepath.Join(c.Store.Dir(), "tls", id, n+".pem"))
		return b
	}
	return &engine.TLS{CA: rd("ca"), Cert: rd("cert"), Key: rd("key")}
}

var hostN int

func (c *Core) addHost(conf store.Host) {
	h := &host{conf: conf, state: "connecting", containers: map[string]*Container{}, images: map[string]*engine.Image{}, prev: map[string]reading{}}
	var t *engine.TLS
	if conf.TLS {
		t = c.tlsFiles(conf.ID)
	}
	var cl *engine.Client
	var err error
	if conf.Kind != "agent" { // an agent calls by itself, see Attach
		cl, err = engine.New(conf.Address, t)
	}
	ctx, cancel := context.WithCancel(c.ctx)
	h.client, h.ctx, h.cancel = cl, ctx, cancel
	c.mu.Lock()
	hostN++
	h.n = hostN
	if old := c.hosts[conf.ID]; old != nil {
		old.cancel()
		h.n = old.n
	}
	c.hosts[conf.ID] = h
	if err != nil {
		h.state, h.err = "down", err.Error()
	}
	c.changed()
	c.mu.Unlock()
	if cl != nil {
		go c.follow(ctx, h)
	}
}

func say(err error) string {
	m := err.Error()
	var t net.Error
	switch {
	case errors.Is(err, context.DeadlineExceeded), errors.As(err, &t) && t.Timeout():
		return "No answer after 5 s"
	case strings.Contains(m, "connection refused"):
		return "Nothing answers at this address"
	case strings.Contains(m, "no such host"):
		return "This name is not known"
	case strings.Contains(m, "no such file or directory"):
		return "The socket is not there"
	case strings.Contains(m, "permission denied"):
		return "Docky may not use this socket"
	case strings.Contains(m, "malformed HTTP response"), strings.Contains(m, "HTTP request to an HTTPS server"):
		return "This port wants TLS"
	case strings.Contains(m, "first record does not look like a TLS handshake"):
		return "This port does not use TLS"
	case strings.Contains(m, "certificate required"), strings.Contains(m, "bad certificate"):
		return "The server wants a client certificate that it knows"
	case strings.Contains(m, "x509:"):
		return "The server's certificate is not trusted: " + m[strings.Index(m, "x509:")+6:]
	case strings.Contains(m, "EOF"), strings.Contains(m, "reset by peer"):
		return "The connection was closed"
	}
	return m
}

// follow keeps one host connected for as long as it is in the list.
func (c *Core) follow(ctx context.Context, h *host) {
	wait := time.Second
	for ctx.Err() == nil {
		start := time.Now()
		err := c.connect(ctx, h)
		if ctx.Err() != nil {
			h.client.Close()
			return
		}
		if time.Since(start) > time.Minute {
			wait = time.Second
		}
		c.mu.Lock()
		h.state, h.err, h.prev = "down", say(err), map[string]reading{}
		c.changed()
		c.mu.Unlock()
		select {
		case <-ctx.Done():
		case <-time.After(wait):
		}
		wait = min(wait*2, 30*time.Second)
	}
}

func (c *Core) connect(ctx context.Context, h *host) error {
	quick, stop := context.WithTimeout(ctx, 5*time.Second)
	defer stop()
	v, err := h.client.Connect(quick)
	if err != nil {
		return err
	}
	info, err := h.client.Info(quick)
	if err != nil {
		return err
	}
	if h.conf.ID == "local" {
		if id := findSelf(); id != "" {
			c.mu.Lock()
			c.selfID = id
			c.mu.Unlock()
		}
	}
	ectx, end := context.WithCancel(ctx)
	defer end()
	events := make(chan engine.Event, 1024)
	done := make(chan error, 1)
	ready := make(chan struct{})
	var once sync.Once
	go func() {
		done <- h.client.Events(ectx, func() { once.Do(func() { close(ready) }) }, func(e engine.Event) {
			select {
			case events <- e:
			case <-ectx.Done():
			}
		})
	}()
	select {
	case <-ready:
	case err := <-done:
		return err
	case <-time.After(5 * time.Second):
		return context.DeadlineExceeded
	}
	if err := c.list(ctx, h); err != nil {
		return err
	}
	c.mu.Lock()
	h.state, h.err, h.engine, h.engineID, h.cpus, h.mem = "up", "", v.Version, info.ID, info.NCPU, info.MemTotal
	c.changed()
	c.mu.Unlock()
	if h.conf.ID == "local" {
		c.checkMounts(h)
	}
	for {
		select {
		case err := <-done:
			return err
		case e := <-events:
			c.event(ctx, h, e)
		}
	}
}

func (c *Core) list(ctx context.Context, h *host) error {
	ctx, stop := context.WithTimeout(ctx, 30*time.Second)
	defer stop()
	l, err := h.client.Containers(ctx)
	if err != nil {
		return err
	}
	if err := c.readImages(ctx, h); err != nil {
		return err
	}
	found := map[string]*Container{}
	var mu sync.Mutex
	var wg sync.WaitGroup
	slots := make(chan struct{}, 8)
	for _, x := range l {
		if x.Labels[engine.HelperLabel] != "" {
			continue
		}
		wg.Add(1)
		slots <- struct{}{}
		go func() {
			defer func() { <-slots; wg.Done() }()
			if r, err := h.client.Inspect(ctx, x.ID); err == nil {
				mu.Lock()
				found[x.ID] = convert(r)
				mu.Unlock()
			}
		}()
	}
	wg.Wait()
	c.mu.Lock()
	h.containers = found
	c.changed()
	c.mu.Unlock()
	return ctx.Err()
}

func (c *Core) readImages(ctx context.Context, h *host) error {
	l, err := h.client.Images(ctx)
	if err != nil {
		return err
	}
	m := make(map[string]*engine.Image, len(l))
	for i := range l {
		m[l[i].ID] = &l[i]
	}
	c.mu.Lock()
	h.images = m
	c.changed()
	c.mu.Unlock()
	return nil
}

func (c *Core) event(ctx context.Context, h *host, e engine.Event) {
	if e.Type == "image" {
		if e.Action == "pull" || e.Action == "tag" || e.Action == "untag" || e.Action == "delete" || e.Action == "load" || e.Action == "import" {
			c.readImages(ctx, h)
		}
		return
	}
	if strings.HasPrefix(e.Action, "exec_") || e.Action == "top" || e.Action == "attach" || e.Action == "resize" {
		return
	}
	if e.Action == "destroy" {
		c.mu.Lock()
		delete(h.containers, e.Actor.ID)
		delete(h.prev, e.Actor.ID)
		c.changed()
		c.mu.Unlock()
		return
	}
	c.inspect(ctx, h, e.Actor.ID)
}

func (c *Core) inspect(ctx context.Context, h *host, id string) {
	ctx, stop := context.WithTimeout(ctx, 10*time.Second)
	defer stop()
	r, err := h.client.Inspect(ctx, id)
	c.mu.Lock()
	defer c.mu.Unlock()
	if err != nil {
		if engine.Status(err) == 404 {
			delete(h.containers, id)
			c.changed()
		}
		return
	}
	if r.Config.Labels[engine.HelperLabel] != "" {
		return
	}
	h.containers[id] = convert(r)
	c.changed()
}

func goodTime(s string) string {
	if strings.HasPrefix(s, "0001-") {
		return ""
	}
	return s
}

func convert(r engine.Container) *Container {
	l := r.Config.Labels
	v := &Container{ID: r.ID, Name: r.Name, Image: r.Config.Image, ImageID: r.Image, State: r.State.Status, ExitCode: r.State.ExitCode,
		CreatedAt: goodTime(r.Created), StartedAt: goodTime(r.State.StartedAt), FinishedAt: goodTime(r.State.FinishedAt), Network: r.HostConfig.NetworkMode,
		Project: l["com.docker.compose.project"], Service: l["com.docker.compose.service"],
		oom: r.State.OOMKilled, memory: r.HostConfig.Memory, tty: r.Config.Tty,
		dir: l["com.docker.compose.project.working_dir"], oneoff: strings.EqualFold(l["com.docker.compose.oneoff"], "true"), num: l["com.docker.compose.container-number"]}
	if r.State.Health != nil && r.State.Health.Status != "none" {
		v.Health = r.State.Health.Status
	}
	for _, m := range r.Mounts {
		v.mounts = append(v.mounts, mount{m.Type, m.Source, m.Destination})
	}
	// published ports: the real ones while it runs, the wanted ones otherwise
	src := r.NetworkSettings.Ports
	if r.State.Status != "running" && r.State.Status != "paused" {
		src = r.HostConfig.PortBindings
	}
	seen := map[Port]bool{}
	for k, bs := range src {
		n, proto, _ := strings.Cut(k, "/")
		in, _ := strconv.Atoi(n)
		for _, b := range bs {
			out, _ := strconv.Atoi(b.HostPort)
			p := Port{Host: out, Container: in, Proto: proto}
			if !anyIP(b.HostIP) {
				p.IP = b.HostIP
			}
			if out > 0 && !seen[p] {
				seen[p] = true
				v.Ports = append(v.Ports, p)
			}
		}
	}
	sort.Slice(v.Ports, func(i, j int) bool {
		a, b := v.Ports[i], v.Ports[j]
		if a.Container != b.Container {
			return a.Container < b.Container
		}
		if a.Host != b.Host {
			return a.Host < b.Host
		}
		return a.Proto+a.IP < b.Proto+b.IP
	})
	return v
}

// checkMounts makes sure Docky uses the path the docker folder has on the server, see serverPath.
func (c *Core) checkMounts(h *host) {
	c.mu.Lock()
	defer c.mu.Unlock()
	self := h.containers[c.selfID]
	if self == nil || c.Files == nil {
		return
	}
	for _, m := range self.mounts {
		if m.dest == c.inside || strings.HasPrefix(c.Dir, m.dest+"/") && m.source == m.dest {
			if m.source == m.dest || m.source == c.Dir {
				return
			}
			c.badDir = true
			c.notices["dir"] = Notice{"dir", "error", "Docky cannot use " + m.source + " under the name " + c.inside + ". In Docky's compose file, write the same path on both sides, " + m.source + ":" + m.source + ", and set DOCKY_DIR to it. Starting is off until then."}
			c.changed()
			return
		}
	}
	c.badDir = true
	c.notices["dir"] = Notice{"dir", "error", "No docker folder is mounted into Docky. Add one as " + c.inside + " under volumes in Docky's compose file."}
	c.changed()
}

// ---- adding and removing hosts ----

type HostInput struct {
	Name    string `json:"name"`
	Kind    string `json:"kind"`
	Address string `json:"address"`
	TLS     bool   `json:"tls"`
	CA      string `json:"ca"`
	Cert    string `json:"cert"`
	Key     string `json:"key"`
}

var tcpAddr = regexp.MustCompile(`^[\w.\-]+:\d{1,5}$|^\[[0-9a-fA-F:]+\]:\d{1,5}$`)

func (c *Core) conf(id string, in HostInput) (store.Host, *engine.TLS, error) {
	h := store.Host{ID: id, Name: strings.TrimSpace(in.Name), Kind: in.Kind}
	a := strings.TrimSpace(in.Address)
	switch in.Kind {
	case "agent":
		if h.Key = c.agentKey(id); h.Key == "" {
			h.Key = agent.NewKey()
		}
	case "tcp":
		a = strings.TrimPrefix(a, "tcp://")
		if !tcpAddr.MatchString(a) {
			return h, nil, fail("bad_request", "Write the address as host:port, such as 10.0.0.20:2376.")
		}
		h.Address, h.TLS = "tcp://"+a, in.TLS
	case "socket":
		a = strings.TrimPrefix(a, "unix://")
		if !filepath.IsAbs(a) {
			return h, nil, fail("bad_request", "The socket path starts with /.")
		}
		h.Address = "unix://" + a
	default:
		return h, nil, fail("bad_request", "Choose agent, TCP or socket.")
	}
	if !h.TLS {
		return h, nil, nil
	}
	t := &engine.TLS{CA: []byte(in.CA), Cert: []byte(in.Cert), Key: []byte(in.Key)}
	if in.CA == "" && in.Cert == "" && in.Key == "" && id != "" {
		t = c.tlsFiles(id)
	}
	return h, t, nil
}

func (c *Core) try(h store.Host, t *engine.TLS) (string, string, error) {
	cl, err := engine.New(h.Address, t)
	if err != nil {
		return "", "", err
	}
	defer cl.Close()
	ctx, stop := context.WithTimeout(c.ctx, 5*time.Second)
	defer stop()
	v, err := cl.Connect(ctx)
	if err != nil {
		return "", "", errors.New(say(err))
	}
	i, err := cl.Info(ctx)
	if err != nil {
		return "", "", errors.New(say(err))
	}
	return v.Version, i.ID, nil
}

// TestHost tries to connect without saving anything.
func (c *Core) TestHost(id string, in HostInput) (string, error) {
	if in.Kind == "agent" {
		return "", fail("bad_request", "An agent connects by itself.")
	}
	h, t, err := c.conf(id, in)
	if err != nil {
		return "", err
	}
	v, eid, err := c.try(h, t)
	if err != nil {
		return "", err
	}
	return v, c.sameEngine(id, eid)
}

func (c *Core) sameEngine(id, eid string) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	for _, o := range c.hosts {
		if o.conf.ID != id && o.engineID == eid && eid != "" {
			return fail("exists", "This is the same Docker as %s, which is already in the list.", o.conf.Name)
		}
	}
	return nil
}

// SaveHost adds a host, or changes one when id is set.
func (c *Core) SaveHost(id string, in HostInput) (string, error) {
	if id == "local" {
		return "", fail("bad_request", "This machine cannot be changed.")
	}
	h, t, err := c.conf(id, in)
	if err != nil {
		return "", err
	}
	if h.Name == "" || len(h.Name) > 60 {
		return "", fail("bad_request", "Give it a name.")
	}
	c.mu.Lock()
	old, known := c.hosts[id]
	known = known && (old.conf.Kind == "agent") == (in.Kind == "agent")
	for _, o := range c.hosts {
		if o.conf.ID != id && strings.EqualFold(o.conf.Name, h.Name) {
			c.mu.Unlock()
			return "", fail("exists", "That name is taken.")
		}
	}
	c.mu.Unlock()
	if id != "" && !known {
		return "", fail("not_found", "This host is not in the list.")
	}
	// a host that does not answer may still be added, but not the same engine twice
	if h.Kind != "agent" {
		if _, err := engine.New(h.Address, t); err != nil {
			return "", fail("bad_request", "%s", err.Error())
		}
		if _, eid, err := c.try(h, t); err == nil {
			if err := c.sameEngine(id, eid); err != nil {
				return "", err
			}
		}
	}
	if id == "" {
		b := make([]byte, 4)
		rand.Read(b)
		h.ID = hex.EncodeToString(b)
	}
	dir := filepath.Join(c.Store.Dir(), "tls", h.ID)
	if h.TLS {
		err := os.MkdirAll(dir, 0o700)
		for n, b := range map[string][]byte{"ca": t.CA, "cert": t.Cert, "key": t.Key} {
			err = errors.Join(err, os.WriteFile(filepath.Join(dir, n+".pem"), b, 0o600))
		}
		if err != nil {
			return "", err
		}
	} else {
		os.RemoveAll(dir)
	}
	err = c.Store.Update(func(d *store.Data) {
		next := make([]store.Host, 0, len(d.Hosts)+1)
		done := false
		for _, o := range d.Hosts {
			if o.ID == h.ID {
				o, done = h, true
			}
			next = append(next, o)
		}
		if !done {
			next = append(next, h)
		}
		d.Hosts = next
	})
	switch {
	case err != nil:
	case known && h.Kind == "agent": // only its name, it stays connected
		c.mu.Lock()
		old.conf = h
		c.changed()
		c.mu.Unlock()
	default:
		c.addHost(h)
	}
	return h.ID, err
}

func (c *Core) RemoveHost(id string) error {
	c.mu.Lock()
	h := c.hosts[id]
	if h == nil || id == "local" {
		c.mu.Unlock()
		return fail("not_found", "This host cannot be removed.")
	}
	h.cancel()
	delete(c.hosts, id)
	c.changed()
	c.mu.Unlock()
	os.RemoveAll(filepath.Join(c.Store.Dir(), "tls", id))
	return c.Store.Update(func(d *store.Data) {
		next := make([]store.Host, 0, len(d.Hosts))
		for _, o := range d.Hosts {
			if o.ID != id {
				next = append(next, o)
			}
		}
		d.Hosts = next
	})
}

// Client gives the connection to a host that answers.
func (c *Core) Client(id string) (*engine.Client, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	h := c.hosts[id]
	if h == nil {
		return nil, fail("not_found", "This host is not in the list.")
	}
	if h.state != "up" || h.client == nil {
		return nil, fail("host_down", "%s is not answering. %s", h.conf.Name, h.err)
	}
	return h.client, nil
}

// Container finds one container.
func (c *Core) Container(hostID, id string) (Container, *engine.Client, error) {
	cl, err := c.Client(hostID)
	if err != nil {
		return Container{}, nil, err
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	v := c.hosts[hostID].containers[id]
	if v == nil {
		return Container{}, nil, fail("not_found", "This container does not exist any more.")
	}
	x := *v
	x.Protected = hostID == "local" && id == c.selfID
	if hostID == "local" {
		for _, st := range c.stacks {
			if x.Project != "" && st.res.Project == x.Project {
				x.Stack = st.id
			}
		}
	}
	return x, cl, nil
}

// TTY tells how to read a container's log.
func (v Container) TTY() bool { return v.tty }

// Act starts, stops, restarts or deletes one container.
func (c *Core) Act(ctx context.Context, hostID, id, verb string, force bool) error {
	v, cl, err := c.Container(hostID, id)
	if err != nil {
		return err
	}
	if v.Protected {
		return fail("protected", "Docky cannot %s itself. Do it on the server.", map[string]string{"remove": "delete"}[verb]+map[string]string{"start": "start", "stop": "stop", "restart": "restart"}[verb])
	}
	c.mu.Lock()
	busy := v.Stack != "" && c.locks[v.Stack]
	if !busy && v.Stack != "" {
		c.touched[v.Stack]++
	}
	c.mu.Unlock()
	if busy {
		return fail("busy", "Docky is still working on %s.", v.Stack)
	}
	switch verb {
	case "start":
		err = cl.Start(ctx, id)
	case "stop":
		err = cl.Stop(ctx, id)
	case "restart":
		err = cl.Restart(ctx, id)
	case "remove":
		if !force && (v.State == "running" || v.State == "restarting" || v.State == "paused") {
			return fail("in_use", "%s is running.", v.Name)
		}
		err = cl.Remove(ctx, id, force)
	}
	if engine.Status(err) == 404 {
		return fail("not_found", "This container does not exist any more.")
	}
	if err != nil {
		return fail("docker_error", "%s", err.Error())
	}
	return nil
}
