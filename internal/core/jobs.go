// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.

package core

import (
	"bufio"
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"maps"
	"net/url"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/bunnxr/docky/internal/compose"
	"github.com/bunnxr/docky/internal/engine"
	"github.com/bunnxr/docky/internal/explain"
	"github.com/bunnxr/docky/internal/store"
)

const maxLog = 400

type run struct {
	job    *Job
	cancel context.CancelFunc
	ctx    context.Context
}

var actions = []string{"start", "stop", "restart", "down", "update", "deploy", "undo"}

func heavy(a string) bool { return a == "update" || a == "deploy" }

// AddJob starts work on one or more stacks. It runs here, so the page can be closed.
func (c *Core) AddJob(action string, items []Item) (Job, error) {
	if !slices.Contains(actions, action) && action != "apply" || len(items) == 0 || len(items) > 200 {
		return Job{}, fail("bad_request", "Nothing to do.")
	}
	// "apply" is a start of what runs already, with the file as it is now
	apply := action == "apply"
	if apply {
		action = "start"
	}
	s := c.Snapshot()
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.badDir {
		return Job{}, fail("protected", "%s", c.notices["dir"].Message)
	}
	b := make([]byte, 6)
	rand.Read(b)
	j := &Job{ID: hex.EncodeToString(b), Action: action, State: "queued", CreatedAt: time.Now()}
	for _, in := range items {
		st, ok := s.Stacks[in.Stack]
		switch {
		case !ok:
			return Job{}, fail("not_found", "%s does not exist.", in.Stack)
		case st.Protected:
			return Job{}, fail("protected", "Docky cannot do this to itself. Do it on the server.")
		case st.Broken:
			return Job{}, fail("invalid_compose", "The compose file of %s is not valid.", in.Stack)
		case action == "down" && len(in.Services) > 0:
			return Job{}, fail("bad_request", "Only a whole stack can be taken down.")
		case action == "undo" && st.Undo == nil:
			return Job{}, fail("not_found", "There is no update to undo for %s.", in.Stack)
		}
		for _, n := range in.Services {
			if !slices.ContainsFunc(st.Services, func(v Service) bool { return v.Name == n }) {
				return Job{}, fail("not_found", "%s has no service %s.", in.Stack, n)
			}
		}
		it := &Item{Stack: in.Stack, Services: in.Services, Apply: apply, State: "queued", Step: "Waiting", Rows: map[string]string{}, Log: []string{}, keys: map[string]int{}}
		if apply || action == "restart" && len(in.Services) == 0 {
			on := runningOf(st, s)
			if len(on) == 0 {
				return Job{}, fail("bad_request", "No service of %s is running.", in.Stack)
			}
			if !allOf(st, on) {
				it.Services = on
			}
		}
		if it.Services == nil {
			it.Services = []string{}
		}
		it.Commands = c.commands(action, st, it, s)
		j.Items = append(j.Items, it)
	}
	for _, o := range c.jobs {
		if o.State == "queued" && o.Action == action && same(o.Items, j.Items) {
			return o.copy(), nil
		}
	}
	ctx, cancel := context.WithCancel(c.ctx)
	r := &run{job: j, ctx: ctx, cancel: cancel}
	c.jobs = append(c.jobs, j)
	c.running[j.ID] = r
	// the last 20 stay
	for i := 0; len(c.jobs) > 20 && i < len(c.jobs); {
		if c.jobs[i].FinishedAt != nil {
			c.jobs = slices.Delete(c.jobs, i, i+1)
		} else {
			i++
		}
	}
	c.changed()
	go c.work(r)
	return j.copy(), nil
}

// copy is safe to read while the job goes on.
func (j *Job) copy() Job {
	n := *j
	n.Items = make([]*Item, len(j.Items))
	for i, it := range j.Items {
		x := *it
		x.Rows, x.Log, x.keys = maps.Clone(it.Rows), slices.Clone(it.Log), nil
		n.Items[i] = &x
	}
	return n
}

func same(a, b []*Item) bool {
	return slices.EqualFunc(a, b, func(x, y *Item) bool {
		return x.Stack == y.Stack && x.Apply == y.Apply && slices.Equal(x.Services, y.Services)
	})
}

// commands are shown as they would be typed.
func (c *Core) commands(action string, st Stack, it *Item, s State) []string {
	pre := "cd " + quote(filepath.Join(c.Dir, st.ID)) + " && docker compose "
	to := ""
	if len(it.Services) > 0 {
		to = " " + strings.Join(it.Services, " ")
	}
	switch action {
	case "start":
		return []string{pre + strings.Join(startArgs(it), " ")}
	case "stop", "restart", "down":
		return []string{pre + action + to}
	case "deploy":
		if to == "" {
			return []string{pre + "pull", pre + "up -d --force-recreate --remove-orphans"}
		}
		return []string{pre + "pull" + to, pre + "up -d --force-recreate" + to}
	case "update":
		up := []string{pre + "pull" + to}
		for _, a := range upArgs(st, s, it.Services) {
			up = append(up, pre+strings.Join(a, " "))
		}
		return up
	case "undo":
		cmds := slices.Clone(st.Undo.Commands)
		for _, a := range upArgs(st, s, st.Undo.Services) {
			a = slices.Insert(slices.Clone(a), 2, "--pull", "never")
			cmds = append(cmds, pre+strings.Join(a, " "))
		}
		return cmds
	}
	return nil
}

var plainWord = regexp.MustCompile(`^[\w./:@=+-]+$`)

func quote(s string) string {
	if plainWord.MatchString(s) {
		return s
	}
	return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
}

func startArgs(it *Item) []string {
	a := []string{"up", "-d"}
	if it.Apply && len(it.Services) > 0 {
		a = append(a, "--no-deps")
	}
	return append(a, it.Services...)
}

// runningOf lists the services of the file that run now.
func runningOf(st Stack, s State) (on []string) {
	up := map[string]bool{}
	for _, v := range s.Containers {
		if v.Stack == st.ID && (v.State == "running" || v.State == "restarting") {
			up[v.Service] = true
		}
	}
	for _, v := range st.Services {
		if up[v.Name] {
			on = append(on, v.Name)
		}
	}
	return on
}

// allOf says whether Compose means the same services when none is named. It leaves out those with a profile.
func allOf(st Stack, on []string) bool {
	return len(on) == len(st.Services) && !slices.ContainsFunc(st.Services, func(v Service) bool { return len(v.Profiles) > 0 })
}

// upArgs replaces what changed. Services that run stay running, stopped ones stay stopped.
func upArgs(st Stack, s State, changed []string) [][]string {
	on := runningOf(st, s)
	has := map[string]bool{}
	for _, v := range s.Containers {
		if v.Stack == st.ID && v.Service != "" {
			has[v.Service] = true
		}
	}
	var off []string
	for _, v := range st.Services {
		if !slices.Contains(on, v.Name) && has[v.Name] && (len(changed) == 0 || slices.Contains(changed, v.Name)) {
			off = append(off, v.Name)
		}
	}
	var out [][]string
	if allOf(st, on) {
		out = append(out, []string{"up", "-d"})
	} else if len(on) > 0 {
		out = append(out, append([]string{"up", "-d", "--no-deps"}, on...))
	}
	if len(off) > 0 {
		out = append(out, append([]string{"up", "--no-start", "--no-deps"}, off...))
	}
	return out
}

// Cancel stops a job. What is done already stays.
func (c *Core) Cancel(id string) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	r := c.running[id]
	if r == nil {
		return fail("not_found", "This job is not running.")
	}
	r.cancel()
	return nil
}

func (c *Core) work(r *run) {
	j := r.job
	h := heavy(j.Action)
	if !c.acquire(r, func() bool { return !h || !c.heavy }, func() {
		if h {
			c.heavy = true
		}
		j.State = "running"
	}) {
		c.finish(r)
		return
	}
	for _, it := range j.Items {
		if r.ctx.Err() != nil {
			break
		}
		if !c.acquire(r, func() bool { return !c.locks[it.Stack] }, func() { c.locks[it.Stack] = true; c.touched[it.Stack]++ }) {
			break
		}
		t := time.Now()
		c.mu.Lock()
		was := c.touched[it.Stack]
		c.mu.Unlock()
		ok := c.item(r, it)
		c.mu.Lock()
		delete(c.locks, it.Stack) // from here on the user can stop it again
		it.Rows = map[string]string{}
		c.changed()
		c.mu.Unlock()
		if ok && starts(j.Action) {
			c.step(it, "Checking that it stays up")
			ok = c.staysUp(r.ctx, it, was, 1500*time.Millisecond)
		}
		if ok {
			c.step(it, map[string]string{"start": "Started", "stop": "Stopped", "restart": "Restarted", "down": "Deleted", "deploy": "Started again", "update": "Updated", "undo": "Update undone"}[j.Action])
		}
		c.mu.Lock()
		it.Seconds = float64(time.Since(t).Milliseconds()/100) / 10
		switch {
		case ok:
			it.State, it.P = "done", 1
		case r.ctx.Err() != nil:
			it.State, it.Step = "canceled", "Canceled"
		default:
			it.State = "failed"
		}
		c.changed()
		c.mu.Unlock()
		if ok && starts(j.Action) {
			go c.lateCrash(j, it, was)
		}
	}
	if h {
		c.mu.Lock()
		c.heavy = false
		c.mu.Unlock()
	}
	c.finish(r)
}

// acquire waits until free says yes, then takes it.
func (c *Core) acquire(r *run, free func() bool, take func()) bool {
	for {
		c.mu.Lock()
		if free() {
			take()
			c.changed()
			c.mu.Unlock()
			return true
		}
		c.mu.Unlock()
		select {
		case <-r.ctx.Done():
			return false
		case <-time.After(100 * time.Millisecond):
		}
	}
}

func (c *Core) finish(r *run) {
	c.mu.Lock()
	defer c.mu.Unlock()
	now := time.Now()
	j := r.job
	j.State, j.FinishedAt = "done", &now
	for _, it := range j.Items {
		if it.State == "queued" {
			it.State, it.Step = "canceled", "Not done"
		}
	}
	for _, it := range j.Items {
		if it.State == "canceled" && j.State == "done" {
			j.State = "canceled"
		}
		if it.State == "failed" {
			j.State = "failed"
		}
	}
	r.cancel()
	delete(c.running, j.ID)
	c.changed()
}

func (c *Core) log(it *Item, key, text string) {
	if key != "" {
		if i, ok := it.keys[key]; ok {
			it.Log[i] = text
			return
		}
		it.keys[key] = len(it.Log)
	}
	if len(it.Log) >= maxLog {
		return
	}
	it.Log = append(slices.Clip(it.Log), text)
}

// item does the work for one stack.
func (c *Core) item(r *run, it *Item) bool {
	action := r.job.Action
	s := c.Snapshot()
	st, ok := s.Stacks[it.Stack]
	if !ok || st.Broken {
		c.step(it, "The compose file is gone or not valid")
		return false
	}
	p := &progress{c: c, it: it, st: st, action: action, byName: map[string]string{}, layers: map[string]map[string][2]int64{}, images: map[string]string{}, out: &strings.Builder{}}
	p.prepare(s)
	c.mu.Lock()
	it.State, it.Step = "working", map[string]string{"start": "Starting", "stop": "Stopping", "restart": "Restarting", "down": "Deleting", "undo": "Going back"}[action]
	if heavy(action) {
		it.State, it.Step = "pulling", "Looking for new images"
	}
	if action == "start" {
		for _, x := range st.Problems {
			if x.Severity == "warning" && strings.HasPrefix(x.Message, "Port ") {
				c.log(it, "", "Warning: "+x.Message)
			}
		}
	}
	c.changed()
	c.mu.Unlock()

	if action == "start" || action == "deploy" {
		if who := c.unbuilt(st, it); who != "" {
			c.mu.Lock()
			it.Reason = explain.Build(who, filepath.Join(c.Dir, st.ID))
			it.Step = it.Reason.Title
			c.mu.Unlock()
			return false
		}
	}
	dir := filepath.Join(c.Dir, st.ID)
	var runs [][]string
	switch action {
	case "start":
		runs = [][]string{startArgs(it)}
	case "stop", "restart", "down":
		runs = [][]string{append([]string{action}, it.Services...)}
	case "deploy":
		runs = [][]string{append([]string{"pull", "--ignore-buildable"}, it.Services...), append([]string{"up", "-d", "--force-recreate"}, it.Services...)}
		if len(it.Services) == 0 {
			runs[1] = append(runs[1], "--remove-orphans")
		}
	case "update":
		runs = append([][]string{append([]string{"pull", "--ignore-buildable"}, it.Services...)}, upArgs(st, s, it.Services)...)
	case "undo":
		if !c.tagBack(r.ctx, it) {
			return false
		}
		for _, a := range upArgs(st, s, st.Undo.Services) {
			runs = append(runs, slices.Insert(slices.Clone(a), 2, "--pull", "never"))
		}
	}
	old := c.imagesOf(st.ID)
	c.mu.Lock()
	first := len(it.Commands) - len(runs)
	c.mu.Unlock()
	for i, args := range runs {
		c.mu.Lock()
		if k := first + i; k >= 0 && k < len(it.Commands) {
			c.log(it, "", "$ "+it.Commands[k])
		}
		if i > 0 && heavy(action) {
			it.State = "working"
		}
		c.changed()
		c.mu.Unlock()
		if !p.run(r.ctx, dir, args) {
			c.failed(it, p, r.ctx.Err() != nil)
			return false
		}
	}
	if action == "update" {
		c.keepOld(st.ID, old)
	}
	if action == "undo" {
		c.undone(st)
	}
	return true
}

func (c *Core) step(it *Item, s string) {
	c.mu.Lock()
	it.Step = s
	c.changed()
	c.mu.Unlock()
}

// unbuilt names a service that needs a build first.
func (c *Core) unbuilt(st Stack, it *Item) string {
	c.mu.Lock()
	defer c.mu.Unlock()
	h := c.hosts["local"]
	for _, v := range st.Services {
		if !v.Build || len(it.Services) > 0 && !slices.Contains(it.Services, v.Name) || len(v.Profiles) > 0 {
			continue
		}
		want := cmpOr(v.Image, st.Project+"-"+v.Name)
		found := false
		for _, i := range h.images {
			for _, t := range i.RepoTags {
				found = found || t == want || t == want+":latest"
			}
		}
		if !found {
			return v.Name
		}
	}
	return ""
}

func (c *Core) failed(it *Item, p *progress, canceled bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if canceled {
		c.log(it, "", "Canceled")
		return
	}
	h := c.hosts["local"]
	it.Reason = explain.Failure(p.out.String(), func(port string) string {
		for _, v := range h.containers {
			if v.State != "running" {
				continue
			}
			for _, x := range v.Ports {
				if fmt.Sprint(x.Host) == port {
					return v.Name
				}
			}
		}
		return ""
	})
	if it.Reason != nil {
		it.Step = it.Reason.Title
	} else {
		it.Step = "It did not work. Docker's answer is below."
	}
}

// ---- did it stay up ----

func (c *Core) dead(it *Item) (Container, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	st := c.stacks[it.Stack]
	if st == nil {
		return Container{}, false
	}
	for _, v := range c.hosts["local"].containers {
		if v.Project != st.res.Project || v.oneoff || v.Service == "" || len(it.Services) > 0 && !slices.Contains(it.Services, v.Service) {
			continue
		}
		t, _ := time.Parse(time.RFC3339Nano, v.FinishedAt)
		if v.State == "restarting" || v.State == "exited" && v.ExitCode != 0 && time.Since(t) < 15*time.Second {
			return *v, true
		}
	}
	return Container{}, false
}

// staysUp is also true once someone else, such as the user, does something with the stack: then a stop is no crash.
func (c *Core) staysUp(ctx context.Context, it *Item, was int, d time.Duration) bool {
	for end := time.Now().Add(d); time.Now().Before(end) && ctx.Err() == nil; time.Sleep(150 * time.Millisecond) {
		if c.left(it, was) {
			return true
		}
		if v, bad := c.dead(it); bad {
			c.crashed(it, v)
			return false
		}
	}
	return true
}

func (c *Core) left(it *Item, was int) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.touched[it.Stack] != was || c.stacks[it.Stack] == nil
}

func starts(action string) bool {
	return action == "start" || action == "deploy" || action == "update" || action == "undo"
}

func (c *Core) crashed(it *Item, v Container) {
	lines := c.lastLines(v, 40)
	c.mu.Lock()
	defer c.mu.Unlock()
	it.Crash = v.Service
	it.Reason = explain.Crash(v.Service, v.ExitCode, v.oom, v.memory, lines)
	it.Step = it.Reason.Title
	c.changed()
}

// lateCrash looks a little longer. If it stops after all, the report says so.
func (c *Core) lateCrash(j *Job, it *Item, was int) {
	for range 34 {
		time.Sleep(250 * time.Millisecond)
		if c.ctx.Err() != nil || c.left(it, was) {
			return
		}
		if v, bad := c.dead(it); bad {
			c.crashed(it, v)
			c.mu.Lock()
			it.State = "failed"
			if j.FinishedAt != nil {
				j.State = "failed"
			}
			c.changed()
			c.mu.Unlock()
			return
		}
	}
}

func (c *Core) lastLines(v Container, n int) []string {
	cl, err := c.Client("local")
	if err != nil {
		return nil
	}
	ctx, stop := context.WithTimeout(c.ctx, 3*time.Second)
	defer stop()
	r, err := cl.Logs(ctx, v.ID, url.Values{"tail": {fmt.Sprint(n)}})
	if err != nil {
		return nil
	}
	defer r.Close()
	var out []string
	engine.ReadLogs(r, v.tty, func(l engine.Line) error { out = append(out, explain.Clean(l[2])); return nil })
	return out
}

// ---- following Compose ----

type progress struct {
	c      *Core
	it     *Item
	st     Stack
	action string
	byName map[string]string // container name -> service
	images map[string]string // image -> service names
	layers map[string]map[string][2]int64
	total  int // services this is about
	up     int
	out    *strings.Builder
	again  map[string]bool // has a container already
	sent   time.Time
}

func (p *progress) prepare(s State) {
	p.again = map[string]bool{}
	c, it := p.c, p.it
	c.mu.Lock()
	defer c.mu.Unlock()
	for _, v := range p.st.Services {
		if len(it.Services) > 0 && !slices.Contains(it.Services, v.Name) || len(it.Services) == 0 && len(v.Profiles) > 0 {
			continue
		}
		p.total++
		it.Rows[v.Name] = "Waiting"
		if o := p.images[v.Image]; o != "" {
			p.images[v.Image] = o + "," + v.Name
		} else {
			p.images[v.Image] = v.Name
		}
	}
	for _, v := range s.Containers {
		if v.Stack == p.st.ID && v.Service != "" {
			p.byName[v.Name] = v.Service
			p.again[v.Service] = true
			if p.action == "start" && v.State == "running" {
				delete(it.Rows, v.Service)
			}
		}
	}
}

func (p *progress) service(container string) string {
	if s := p.byName[container]; s != "" {
		return s
	}
	// project-service-1, or the name from the compose file
	x := strings.TrimPrefix(container, p.st.Project+"-")
	if i := strings.LastIndexByte(x, '-'); i > 0 && x != container {
		x = x[:i]
	}
	for _, v := range p.st.Services {
		if v.Name == x {
			return x
		}
	}
	if p.total == 1 {
		for n := range p.it.Rows {
			return n
		}
	}
	return ""
}

type event struct {
	ID       string `json:"id"`
	Parent   string `json:"parent_id"`
	Status   string `json:"status"`
	Text     string `json:"text"`
	Details  string `json:"details"`
	Current  int64  `json:"current"`
	Total    int64  `json:"total"`
	Error    bool   `json:"error"`
	Message  string `json:"message"`
	Vertexes any    `json:"vertexes"`
	Statuses any    `json:"statuses"`
}

var ofTwo = regexp.MustCompile(`([\d.]+)\s?([kKMGT]?i?B)?\s?/\s?([\d.]+)\s?([kKMGT]?i?B)`)

func (p *progress) run(ctx context.Context, dir string, args []string) bool {
	cmd := compose.Command(dir, append([]string{"--progress", "json"}, args...)...)
	pr, pw := io.Pipe()
	cmd.Stdout, cmd.Stderr = pw, pw
	if err := cmd.Start(); err != nil {
		p.note("", "The compose program could not be started: "+err.Error())
		return false
	}
	done := make(chan struct{})
	go func() {
		select {
		case <-ctx.Done():
			syscall.Kill(-cmd.Process.Pid, syscall.SIGINT)
			select {
			case <-done:
			case <-time.After(10 * time.Second):
				syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
			}
		case <-done:
		}
	}()
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		sc := bufio.NewScanner(pr)
		sc.Buffer(make([]byte, 64<<10), 4<<20)
		for sc.Scan() {
			p.line(sc.Bytes())
		}
		io.Copy(io.Discard, pr)
	}()
	err := cmd.Wait()
	close(done)
	pw.Close()
	wg.Wait()
	p.c.mu.Lock()
	p.c.changed()
	p.c.mu.Unlock()
	return err == nil && ctx.Err() == nil
}

func (p *progress) note(key, text string) {
	p.c.mu.Lock()
	p.c.log(p.it, key, text)
	p.c.mu.Unlock()
}

func (p *progress) line(b []byte) {
	b = bytes.TrimSpace(b)
	if len(b) == 0 {
		return
	}
	var e event
	if b[0] != '{' || json.Unmarshal(b, &e) != nil {
		t := string(b)
		if m := regexp.MustCompile(`msg="(.*)"$`).FindStringSubmatch(t); m != nil {
			t = strings.ReplaceAll(m[1], `\"`, `"`)
		}
		p.out.WriteString(t + "\n")
		p.note(t, t)
		return
	}
	if e.Vertexes != nil || e.Statuses != nil {
		return
	}
	c, it := p.c, p.it
	c.mu.Lock()
	defer c.mu.Unlock()
	if e.Error {
		p.out.WriteString(e.Message + "\n")
		seen := map[string]bool{}
		for _, l := range strings.Split(e.Message, "\n") {
			if l != "" && !seen[l] {
				seen[l] = true
				c.log(it, l, l)
			}
		}
		return
	}
	kind, name, _ := strings.Cut(e.ID, " ")
	if e.Parent != "" {
		kind, name = "Layer", strings.TrimPrefix(e.Parent, "Image ")
	}
	set := func(svcs, row string) {
		for _, s := range strings.Split(svcs, ",") {
			if _, ok := it.Rows[s]; ok {
				it.Rows[s] = row
			}
		}
	}
	switch kind {
	case "Layer":
		svcs := cmpOr(p.images[name], name)
		l := p.layers[name]
		if l == nil {
			l = map[string][2]int64{}
			p.layers[name] = l
		}
		old := l[e.ID]
		switch {
		case e.Total > 0 && e.Text == "Downloading":
			l[e.ID] = [2]int64{e.Current, e.Total}
		case e.Text == "Download complete" || e.Text == "Pull complete" || e.Text == "Extracting":
			l[e.ID] = [2]int64{old[1], old[1]}
		}
		var got, all int64
		for _, x := range l {
			got, all = got+x[0], all+x[1]
		}
		who := strings.ReplaceAll(svcs, ",", " and ")
		if all > 0 && got < all {
			pc := got * 100 / all
			it.State = "pulling"
			it.Step = fmt.Sprintf("Fetching %s, %s of %s", who, size(got), size(all))
			set(svcs, fmt.Sprintf("Fetching %d %%", pc))
			c.log(it, e.Parent, fmt.Sprintf(" %s  Downloading  %s of %s", e.Parent, size(got), size(all)))
			it.P = max(it.P, p.part()*float64(got)/float64(all))
		} else if e.Text == "Extracting" || all > 0 && got == all {
			it.Step = "Unpacking " + who
			set(svcs, "Unpacking")
			c.log(it, e.Parent, fmt.Sprintf(" %s  Unpacking", e.Parent))
			it.P = max(it.P, p.part()*.95)
		}
		if time.Since(p.sent) < 120*time.Millisecond {
			return
		}
	case "Image":
		svcs := cmpOr(p.images[name], name)
		who := strings.ReplaceAll(svcs, ",", " and ")
		switch e.Text {
		case "Pulling":
			if p.layers[name] == nil {
				it.State = "pulling"
				it.Step = "Looking for the " + who + " image"
				set(svcs, "Looking up")
			}
		case "Pulled":
			set(svcs, "Waiting")
		}
		c.log(it, e.ID, strings.TrimRight(fmt.Sprintf(" %s  %s  %s", e.ID, e.Text, e.Details), " "))
		if e.Status == "Error" {
			p.out.WriteString(e.Details + "\n")
		}
	case "Container":
		it.State = "working"
		s := p.service(name)
		if s != "" {
			p.byName[name] = s
		}
		who := cmpOr(s, name)
		switch e.Text {
		case "Creating", "Recreate", "Starting", "Stopping", "Removing", "Restarting", "Waiting":
			w := e.Text
			if w == "Recreate" {
				w = "Replacing"
			}
			if w == "Waiting" {
				it.Step = "Waiting for " + who + " to be healthy"
			} else {
				it.Step = w + " " + who
			}
			set(who, w)
		case "Created", "Recreated":
			set(who, "Waiting")
		case "Started", "Running", "Stopped", "Removed", "Restarted", "Healthy":
			delete(it.Rows, who)
			p.up++
			if p.total > 0 {
				it.P = max(it.P, min(1, p.part()+(1-p.part())*float64(p.up)/float64(p.total)))
			}
		}
		if e.Status == "Error" {
			p.out.WriteString(e.Text + "\n" + e.Details + "\n")
		}
		c.log(it, e.ID, strings.TrimRight(fmt.Sprintf(" %s  %s  %s", e.ID, e.Text, e.Details), " "))
	default:
		if kind == "Network" && e.Text == "Creating" {
			it.Step = "Creating the network"
		}
		c.log(it, e.ID, strings.TrimRight(fmt.Sprintf(" %s  %s  %s", e.ID, e.Text, e.Details), " "))
	}
	p.sent = time.Now()
	c.changed()
}

// part is how much of the bar belongs to fetching.
func (p *progress) part() float64 {
	if len(p.layers) == 0 && !heavy(p.action) {
		return 0
	}
	return .75
}

func size(n int64) string {
	switch {
	case n >= 1e9:
		return fmt.Sprintf("%.2f GB", float64(n)/1e9)
	case n >= 1e6:
		return fmt.Sprintf("%.0f MB", float64(n)/1e6)
	}
	return fmt.Sprintf("%.0f KB", float64(n)/1e3)
}

// ---- undo an update ----

func (c *Core) imagesOf(stack string) map[string][2]string {
	c.mu.Lock()
	defer c.mu.Unlock()
	m := map[string][2]string{}
	st := c.stacks[stack]
	if st == nil {
		return m
	}
	for _, v := range c.hosts["local"].containers {
		if v.Project == st.res.Project && v.Service != "" && !v.oneoff {
			m[v.Service] = [2]string{v.Image, v.ImageID}
		}
	}
	return m
}

// keepOld notes which image every updated service had.
func (c *Core) keepOld(stack string, old map[string][2]string) {
	if cl, err := c.Client("local"); err == nil {
		// the events may not have arrived yet
		c.list(c.ctx, c.hosts["local"])
		_ = cl
	}
	now := c.imagesOf(stack)
	u := store.Undo{At: time.Now()}
	for s, o := range old {
		if n, ok := now[s]; ok && n[0] == o[0] && n[1] != o[1] && !strings.Contains(o[0], "@") {
			u.Items = append(u.Items, store.Kept{Service: s, Image: o[0], OldID: o[1]})
		}
	}
	if len(u.Items) == 0 {
		return
	}
	slices.SortFunc(u.Items, func(a, b store.Kept) int { return strings.Compare(a.Service, b.Service) })
	c.Store.Update(func(d *store.Data) { m := without(d.Undo, stack); m[stack] = u; d.Undo = m })
	c.Refresh()
}

func short12(id string) string {
	id = strings.TrimPrefix(id, "sha256:")
	return id[:min(12, len(id))]
}

// undoInfo offers the undo while every old image is still there. Needs the lock.
func (c *Core) undoInfo(h *host, st *stack, u store.Undo) *UndoInfo {
	if len(u.Items) == 0 {
		return nil
	}
	x := &UndoInfo{At: u.At}
	for _, k := range u.Items {
		if h.images[k.OldID] == nil {
			return nil
		}
		if !slices.ContainsFunc(st.res.Services, func(s compose.Service) bool { return s.Name == k.Service && s.Image == k.Image }) {
			return nil
		}
		x.Services = append(x.Services, k.Service)
		x.Images = append(x.Images, k.OldID)
		x.Commands = append(x.Commands, "docker tag "+short12(k.OldID)+" "+k.Image)
	}
	return x
}

func (c *Core) tagBack(ctx context.Context, it *Item) bool {
	var u store.Undo
	c.Store.View(func(d *store.Data) { u = d.Undo[it.Stack] })
	cl, err := c.Client("local")
	if err != nil {
		c.step(it, err.Error())
		return false
	}
	c.mu.Lock()
	for _, k := range u.Items {
		if c.hosts["local"].images[k.OldID] == nil {
			it.Step = "An old image is gone, so nothing was changed"
			c.mu.Unlock()
			return false
		}
	}
	c.mu.Unlock()
	for _, k := range u.Items {
		repo, tag := splitRef(k.Image)
		p := "$ docker tag " + short12(k.OldID) + " " + k.Image
		c.mu.Lock()
		c.log(it, "", p)
		c.mu.Unlock()
		if err := cl.Tag(ctx, k.OldID, repo, tag); err != nil {
			c.mu.Lock()
			c.log(it, "", err.Error())
			c.mu.Unlock()
			c.step(it, "The old image could not be used")
			return false
		}
	}
	return true
}

func (c *Core) undone(st Stack) {
	c.Store.Update(func(d *store.Data) {
		u := d.Undo[st.ID]
		m := make(map[string]store.Checked, len(d.Images))
		for k, v := range d.Images {
			m[k] = v
		}
		for _, k := range u.Items {
			if x, ok := m[k.Image]; ok {
				x.Undone = x.Digest
				m[k.Image] = x
			}
		}
		d.Images, d.Undo = m, without(d.Undo, st.ID)
	})
	c.readImages(c.ctx, c.hosts["local"])
}

func splitRef(ref string) (string, string) {
	ref, _, _ = strings.Cut(ref, "@")
	i := strings.LastIndexByte(ref, ':')
	if i < 0 || strings.ContainsRune(ref[i:], '/') {
		return ref, "latest"
	}
	return ref[:i], ref[i+1:]
}
