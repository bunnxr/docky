package core

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"maps"
	"net"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/bunnxr/docky/internal/compose"
	"github.com/bunnxr/docky/internal/files"
	"github.com/bunnxr/docky/internal/store"
)

type Core struct {
	Files *files.Files
	Store *store.Store
	Dir   string

	version, composeVersion string
	boot                    string
	ctx                     context.Context

	mu      sync.Mutex
	hosts   map[string]*host
	stacks  map[string]*stack
	jobs    []*Job
	running map[string]*run
	locks   map[string]bool // stacks a job works on
	touched map[string]int  // goes up each time something is done to a stack
	heavy   bool            // a deploy or update is running
	notices map[string]Notice
	address string
	port80  string
	selfID  string
	inside  string // the docker folder as it is mounted; Dir is its path on the server
	badDir  bool   // the docker folder is not mounted, or its path on the server cannot be used here

	rev     int
	last    map[string][]byte // what the pages have, by kind and ID
	patches [][]byte
	flush   *time.Timer
	subs    map[*Sub]bool
	wake    chan struct{} // for the metrics loop

	// Claims80 is called when a container wants port 80 of the server, or none does any more.
	Claims80 func(claimed bool)
}

type Error struct {
	Code, Message string
	Details       any
}

func (e *Error) Error() string { return e.Message }

func fail(code, msg string, a ...any) error {
	return &Error{Code: code, Message: fmt.Sprintf(msg, a...)}
}

func New(ctx context.Context, st *store.Store, dir, version string) (*Core, error) {
	b := make([]byte, 6)
	rand.Read(b)
	inside := dir
	dir = serverPath(ctx, dir)
	c := &Core{inside: inside, Store: st, Dir: dir, version: version, boot: hex.EncodeToString(b), ctx: ctx,
		hosts: map[string]*host{}, stacks: map[string]*stack{}, running: map[string]*run{}, locks: map[string]bool{}, touched: map[string]int{},
		notices: map[string]Notice{}, last: map[string][]byte{}, subs: map[*Sub]bool{}, wake: make(chan struct{}, 1), Claims80: func(bool) {}}
	f, err := files.New(dir, st.Dir())
	if err != nil {
		c.notices["dir"] = Notice{"dir", "error", "The docker folder is not there. Mount it as " + dir + " in Docky's compose file, then start Docky again."}
		c.badDir = true
	} else {
		c.Files = f
		f.Clean()
	}
	return c, nil
}

// Start connects to everything. It does not wait for answers.
func (c *Core) Start() {
	c.composeVersion = compose.Version()
	c.addHost(store.Host{ID: "local", Name: "This machine", Kind: "local", Address: "unix:///var/run/docker.sock"})
	var l []store.Host
	c.Store.View(func(d *store.Data) { l = slices.Clone(d.Hosts) })
	for _, h := range l {
		c.addHost(h)
	}
	if c.Files != nil {
		go c.watchStacks()
	}
	go c.metrics()
	go c.nightly()
}

// Notice shows a message in Settings; an empty text takes it away.
func (c *Core) Notice(id, severity, msg string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if msg == "" {
		delete(c.notices, id)
	} else {
		c.notices[id] = Notice{id, severity, msg}
	}
	c.changed()
}

// SetAddress tells the pages where Docky can be opened.
func (c *Core) SetAddress(a string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.address = a
	c.changed()
}

// Refresh sends settings that were changed.
func (c *Core) Refresh() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.changed()
}

// ---- building the state ----

func (c *Core) sortedHosts() []*host {
	l := slices.Collect(maps.Values(c.hosts))
	sort.Slice(l, func(i, j int) bool { return l[i].n < l[j].n })
	return l
}

// build makes the whole state from what is known. It is small, so it is made anew each time
// and compared, instead of keeping track of every change.
func (c *Core) build() State {
	s := State{Boot: c.boot, Rev: c.rev, Hosts: map[string]Host{}, Stacks: map[string]Stack{}, Containers: map[string]Container{}, Jobs: map[string]Job{}}
	var data store.Data
	c.Store.View(func(d *store.Data) { data = *d })
	byProject := map[string][]*stack{}
	for _, st := range c.stacks {
		byProject[st.res.Project] = append(byProject[st.res.Project], st)
	}
	var self *Container
	for _, h := range c.sortedHosts() {
		s.Hosts[h.conf.ID] = h.view()
		for id, v := range h.containers {
			x := *v
			x.Host = h.conf.ID
			if img := h.images[x.ImageID]; img != nil {
				x.ImageSize = img.Size
			}
			x.Protected = id == c.selfID && h.conf.ID == "local"
			if h.conf.ID == "local" && x.Project != "" && !x.oneoff {
				if l := byProject[x.Project]; len(l) > 0 {
					x.Stack = l[0].id
				}
			}
			x.Update, x.Undone = h.hasUpdate(&x, data.Images)
			if x.Protected {
				self = &x
			}
			s.Containers[h.conf.ID+"/"+id] = x
		}
	}
	local := c.hosts["local"]
	for _, st := range c.stacks {
		x := Stack{ID: st.id, File: st.res.File, Project: st.res.Project, Broken: !st.res.Valid, Problems: slices.Clone(st.res.Problems), Services: []Service{}, Edited: st.edited}
		if self != nil && self.Stack == st.id {
			x.Protected = true
		}
		for _, v := range st.res.Services {
			sv := Service{Name: v.Name, Image: v.Image, Build: v.Build, Profiles: v.Profiles, Network: v.NetworkMode}
			for _, p := range v.Ports {
				sv.Ports = append(sv.Ports, fmt.Sprint(p.Published))
			}
			x.Services = append(x.Services, sv)
		}
		if l := byProject[st.res.Project]; len(l) > 1 {
			other := l[0]
			if other == st {
				other = l[1]
			}
			x.Broken = true
			x.Problems = append(x.Problems, compose.Problem{Severity: "error", Message: "The folder " + other.id + " uses the same project name, " + st.res.Project + ". Give one of them another name: at the top of its file."})
		}
		if local != nil {
			x.Problems = append(x.Problems, clashes(local, st.res)...)
			for _, v := range local.containers {
				if v.Project == st.res.Project && v.dir != "" && !v.oneoff && filepath.Clean(v.dir) != filepath.Join(c.Dir, st.id) {
					x.Problems = append(x.Problems, compose.Problem{Severity: "warning", Message: "Its containers were started from another folder, " + v.dir + "."})
					break
				}
			}
			x.Undo = c.undoInfo(local, st, data.Undo[st.id])
		}
		s.Stacks[st.id] = x
	}
	for _, j := range c.jobs {
		s.Jobs[j.ID] = j.copy()
	}
	ns := slices.Collect(maps.Values(c.notices))
	sort.Slice(ns, func(i, j int) bool { return ns[i].ID < ns[j].ID })
	if ns == nil {
		ns = []Notice{}
	}
	s.App = App{Version: c.version, Compose: c.composeVersion, Dir: c.Dir, AuthEnabled: data.Settings.AuthEnabled, HomeView: cmpOr(data.Settings.HomeView, "stacks"),
		Notices: ns, CheckedAt: data.CheckedAt, CheckFailed: data.Failed, Address: c.address, Port80: c.port80}
	return s
}

func cmpOr(a, b string) string {
	if a != "" {
		return a
	}
	return b
}

// clashes finds published ports that a running container of another project already has.
func clashes(h *host, r compose.Result) []compose.Problem {
	var out []compose.Problem
	type key struct {
		n     int
		proto string
	}
	mine := map[key]string{}
	for _, s := range r.Services {
		for _, p := range s.Ports {
			k := key{p.Published, p.Proto}
			if k.n == 0 {
				continue
			}
			if o := mine[k]; o != "" && o != s.Name {
				out = append(out, compose.Problem{Severity: "warning", Message: fmt.Sprintf("Port %d is used twice, by %s and %s.", k.n, o, s.Name), Line: p.Line})
			}
			mine[k] = s.Name
			if o := h.portOwner(p.IP, p.Published, p.Proto, r.Project); o != "" {
				out = append(out, compose.Problem{Severity: "warning", Message: fmt.Sprintf("Port %d is already used by %s.", p.Published, o), Line: p.Line})
			}
		}
	}
	return out
}

func (h *host) portOwner(ip string, port int, proto, notProject string) string {
	for _, v := range h.containers {
		if v.State != "running" && v.State != "paused" || notProject != "" && v.Project == notProject {
			continue
		}
		for _, p := range v.Ports {
			if p.Host == port && p.Proto == proto && (anyIP(ip) || anyIP(p.IP) || p.IP == ip) {
				return v.Name
			}
		}
	}
	return ""
}

func anyIP(s string) bool { return s == "" || s == "0.0.0.0" || s == "::" }

// ---- telling the pages ----

// changed plans a patch. Changes within 50 ms go out together. Needs the lock.
func (c *Core) changed() {
	if c.flush == nil {
		c.flush = time.AfterFunc(50*time.Millisecond, c.send)
	}
}

func (c *Core) send() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.flush = nil
	c.sendNow()
}

func (c *Core) sendNow() {
	s := c.build()
	c.claims(s)
	now := map[string][]byte{}
	set := map[string]map[string]json.RawMessage{}
	gone := map[string][]string{}
	put := func(kind, id string, v any) {
		b, err := json.Marshal(v)
		if err != nil {
			return
		}
		k := kind + "\x00" + id
		now[k] = b
		if !bytes.Equal(c.last[k], b) {
			if set[kind] == nil {
				set[kind] = map[string]json.RawMessage{}
			}
			set[kind][id] = b
		}
	}
	for id, v := range s.Hosts {
		put("hosts", id, v)
	}
	for id, v := range s.Stacks {
		put("stacks", id, v)
	}
	for id, v := range s.Containers {
		put("containers", id, v)
	}
	for id, v := range s.Jobs {
		put("jobs", id, v)
	}
	put("app", "", s.App)
	for k := range c.last {
		if _, ok := now[k]; !ok {
			kind, id, _ := strings.Cut(k, "\x00")
			gone[kind] = append(gone[kind], id)
		}
	}
	if len(set) == 0 && len(gone) == 0 {
		return
	}
	c.last = now
	c.rev++
	m := map[string]any{"type": "patch", "rev": c.rev}
	for k, v := range set {
		if k == "app" {
			m[k] = v[""]
		} else {
			m[k] = v
		}
	}
	if len(gone) > 0 {
		m["removed"] = gone
	}
	b, err := json.Marshal(m)
	if err != nil {
		return
	}
	c.patches = append(c.patches, b)
	if len(c.patches) > 256 {
		c.patches = slices.Delete(c.patches, 0, len(c.patches)-256)
	}
	c.publish(b)
}

// Snapshot is the state for a new page.
func (c *Core) Snapshot() State {
	c.mu.Lock()
	defer c.mu.Unlock()
	// what is planned goes out first, so the number on the state is right
	if c.flush != nil {
		c.flush.Stop()
		c.flush = nil
		c.sendNow()
	}
	return c.build()
}

// Sub is one open page.
type Sub struct {
	C     chan []byte // closed when the page is too slow
	stats bool
}

func (c *Core) publish(b []byte) {
	for s := range c.subs {
		c.push(s, b)
	}
}

func (c *Core) push(s *Sub, b []byte) {
	select {
	case s.C <- b:
	default:
		delete(c.subs, s)
		close(s.C)
	}
}

// Subscribe gives a page everything after the state it has.
func (c *Core) Subscribe(boot string, rev int) *Sub {
	st := c.Snapshot()
	c.mu.Lock()
	defer c.mu.Unlock()
	s := &Sub{C: make(chan []byte, 256)}
	c.subs[s] = true
	if miss := c.rev - rev; boot == c.boot && miss >= 0 && miss <= len(c.patches) && miss < 200 {
		for _, p := range c.patches[len(c.patches)-miss:] {
			s.C <- p
		}
		return s
	}
	if st.Rev != c.rev {
		st = c.build()
	}
	b, _ := json.Marshal(map[string]any{"type": "state", "state": st})
	s.C <- b
	return s
}

func (c *Core) Unsubscribe(s *Sub) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.subs[s] {
		delete(c.subs, s)
		close(s.C)
	}
}

// Watch turns the live figures of a page on or off.
func (c *Core) Watch(s *Sub, on bool) {
	c.mu.Lock()
	s.stats = on
	c.mu.Unlock()
	if on {
		select {
		case c.wake <- struct{}{}:
		default:
		}
	}
}

// ---- port 80 ----

// claims looks for a container that publishes port 80, also a stopped one. Needs the lock.
func (c *Core) claims(s State) {
	who := ""
	for _, v := range s.Containers {
		if v.Host != "local" || v.Protected {
			continue
		}
		for _, p := range v.Ports {
			if p.Host == 80 && p.Proto == "tcp" {
				who = v.Name
			}
		}
	}
	if who != c.port80 || who == "" {
		c.port80 = who
		go c.Claims80(who != "")
	}
}

// ---- where this machine is ----

var (
	ipMu sync.Mutex
	ipAt time.Time
	ipIs string
)

// localIP is the address other devices reach this machine at: Tailscale's if there is one.
func localIP() string {
	ipMu.Lock()
	defer ipMu.Unlock()
	if time.Since(ipAt) > 30*time.Second {
		ipIs, ipAt = readIP(), time.Now()
	}
	return ipIs
}

func readIP() string {
	ifs, _ := net.Interfaces()
	for _, i := range ifs {
		if i.Flags&net.FlagUp == 0 {
			continue
		}
		as, _ := i.Addrs()
		for _, a := range as {
			if n, ok := a.(*net.IPNet); ok {
				if v := n.IP.To4(); v != nil && v[0] == 100 && v[1]&0xc0 == 64 {
					return v.String()
				}
			}
		}
	}
	// no packet is sent; the system only picks the interface of the default route
	u, err := net.Dial("udp4", "192.0.2.1:9")
	if err != nil {
		return ""
	}
	defer u.Close()
	return u.LocalAddr().(*net.UDPAddr).IP.String()
}

// findSelf finds the container Docky runs in.
func findSelf() string {
	b, _ := os.ReadFile("/proc/self/mountinfo")
	for _, l := range strings.Split(string(b), "\n") {
		if _, rest, ok := strings.Cut(l, "/containers/"); ok && len(rest) > 64 && strings.Contains(l, " /etc/hostname ") {
			if id := rest[:64]; !strings.ContainsFunc(id, func(r rune) bool { return !strings.ContainsRune("0123456789abcdef", r) }) {
				return id
			}
		}
	}
	return ""
}
