// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.

// Package compose reads compose files and runs the compose program.
package compose

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
	"syscall"
	"time"

	"go.yaml.in/yaml/v4"
)

// Names in the order Compose itself looks for them.
var Names = []string{"compose.yaml", "compose.yml", "docker-compose.yml", "docker-compose.yaml"}

var overrides = []string{"compose.override.yaml", "compose.override.yml", "docker-compose.override.yml", "docker-compose.override.yaml"}

// IsFile tells if a name directly in a stack folder is a compose file.
func IsFile(name string) bool {
	return slices.Contains(Names, name) || slices.Contains(overrides, name)
}

type Problem struct {
	Severity string  `json:"severity"` // "error" or "warning"
	Message  string  `json:"message"`
	Path     *string `json:"path"`
	Line     *int    `json:"line"`
	Missing  string  `json:"missing,omitempty"` // an env file the editor can offer to make
}

type Port struct {
	IP        string
	Published int
	Proto     string
	Line      *int
}

type Service struct {
	Name        string
	Image       string
	Build       bool
	Profiles    []string
	Ports       []Port
	NetworkMode string
}

type Result struct {
	File     string // the file Compose uses
	Project  string
	Services []Service
	Problems []Problem
	Valid    bool
}

// Find gives the compose file of a folder, and all of them if there are more.
func Find(dir string) (string, []string) {
	var all []string
	for _, n := range Names {
		if st, err := os.Stat(filepath.Join(dir, n)); err == nil && st.Mode().IsRegular() {
			all = append(all, n)
		}
	}
	if len(all) == 0 {
		return "", nil
	}
	return all[0], all
}

// Key changes when anything changes that the result depends on.
func Key(dir string) string {
	h := sha256.New()
	for _, n := range append(append(slices.Clone(Names), overrides...), ".env") {
		b, err := os.ReadFile(filepath.Join(dir, n))
		fmt.Fprintf(h, "%s %v %d\n", n, err == nil, len(b))
		h.Write(b)
	}
	if l, err := os.ReadDir(dir); err == nil {
		for _, e := range l {
			fmt.Fprintln(h, e.Name())
		}
	}
	return hex.EncodeToString(h.Sum(nil))
}

var notName = regexp.MustCompile(`[^a-z0-9_-]`)

// ProjectName is a first guess; Compose gives the real one.
func ProjectName(dir string) string {
	return strings.TrimLeft(notName.ReplaceAllString(strings.ToLower(filepath.Base(dir)), ""), "_-")
}

type short struct {
	Name     string `yaml:"name"`
	Services map[string]struct {
		Image       string    `yaml:"image"`
		Build       yaml.Node `yaml:"build"`
		Profiles    []string  `yaml:"profiles"`
		NetworkMode string    `yaml:"network_mode"`
	} `yaml:"services"`
}

// Quick reads names and images without starting Compose, so the list is there at once.
func Quick(dir string) Result {
	f, all := Find(dir)
	r := Result{File: f, Project: ProjectName(dir)}
	b, err := os.ReadFile(filepath.Join(dir, f))
	if err != nil {
		r.Problems = []Problem{{Severity: "error", Message: "The compose file cannot be read: " + errors.Unwrap(err).Error()}}
		return r
	}
	if len(all) > 1 {
		r.Problems = append(r.Problems, Problem{Severity: "warning", Message: "This folder has more than one compose file. Compose uses " + f + "."})
	}
	var s short
	err = yaml.Unmarshal(b, &s)
	if err != nil {
		p := yamlProblem(err)
		r.Problems = append(r.Problems, p)
	}
	if n := envProject(dir); n != "" {
		r.Project = n
	} else if s.Name != "" && !strings.Contains(s.Name, "$") {
		r.Project = s.Name
	}
	for n, v := range s.Services {
		r.Services = append(r.Services, Service{Name: n, Image: v.Image, Build: v.Build.Kind != 0, Profiles: v.Profiles, NetworkMode: v.NetworkMode})
	}
	sort.Slice(r.Services, func(i, j int) bool { return r.Services[i].Name < r.Services[j].Name })
	r.Valid = err == nil && len(s.Services) > 0
	return r
}

func envProject(dir string) string {
	b, _ := os.ReadFile(filepath.Join(dir, ".env"))
	for _, l := range strings.Split(string(b), "\n") {
		if v, ok := strings.CutPrefix(strings.TrimSpace(l), "COMPOSE_PROJECT_NAME="); ok {
			return strings.Trim(strings.TrimSpace(v), `"'`)
		}
	}
	return ""
}

// Binary is the compose program. Found once at the start.
var Binary = func() string {
	for _, p := range []string{"docker-compose", "/usr/libexec/docker/cli-plugins/docker-compose", "/usr/local/lib/docker/cli-plugins/docker-compose", "/usr/lib/docker/cli-plugins/docker-compose"} {
		if f, err := exec.LookPath(p); err == nil {
			return f
		}
	}
	return "docker-compose"
}()

// Env is all a compose run gets. Docky's own settings stay out of other people's files.
func Env() []string {
	env := []string{"PATH=" + os.Getenv("PATH"), "HOME=" + cmpOr(os.Getenv("HOME"), "/root"), "COMPOSE_MENU=0"}
	for _, k := range []string{"DOCKER_CONFIG", "TZ", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy"} {
		if v, ok := os.LookupEnv(k); ok {
			env = append(env, k+"="+v)
		}
	}
	return env
}

func cmpOr(a, b string) string {
	if a != "" {
		return a
	}
	return b
}

// Command prepares a compose run in a folder. It gets its own process group, so a cancel reaches its children too.
func Command(dir string, args ...string) *exec.Cmd {
	c := exec.Command(Binary, args...)
	c.Dir, c.Env = dir, append(Env(), "PWD="+dir) // PWD keeps the name of a folder behind a link
	c.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	return c
}

func run(ctx context.Context, dir string, in []byte, args ...string) (stdout, stderr []byte, err error) {
	ctx, stop := context.WithTimeout(ctx, 10*time.Second)
	defer stop()
	c := exec.CommandContext(ctx, Binary, args...)
	c.Dir, c.Env = dir, append(Env(), "PWD="+dir) // PWD keeps the name of a folder behind a link
	if in != nil {
		c.Stdin = bytes.NewReader(in)
	}
	var o, e bytes.Buffer
	c.Stdout, c.Stderr = &o, &e
	err = c.Run()
	if ctx.Err() != nil {
		err = errors.New("Compose took too long to answer")
	}
	return o.Bytes(), e.Bytes(), err
}

// Version is the version of the compose program.
func Version() string {
	o, _, err := run(context.Background(), "/", nil, "version", "--short")
	if err != nil {
		return ""
	}
	return strings.TrimPrefix(strings.TrimSpace(string(o)), "v")
}

type config struct {
	Name     string `json:"name"`
	Services map[string]struct {
		Image       string          `json:"image"`
		Build       json.RawMessage `json:"build"`
		Profiles    []string        `json:"profiles"`
		NetworkMode string          `json:"network_mode"`
		Ports       []struct {
			HostIP    string `json:"host_ip"`
			Published string `json:"published"`
			Protocol  string `json:"protocol"`
		} `json:"ports"`
	} `json:"services"`
}

// Check lets Compose judge a folder. With content, that text stands in for the file called name.
func Check(ctx context.Context, dir, name string, content []byte) Result {
	r := Result{File: name, Project: ProjectName(dir)}
	main, all := Find(dir)
	text := content
	args := []string{"--project-directory", dir, "--profile", "*"}
	switch {
	case content == nil:
		r.File = main
		text, _ = os.ReadFile(filepath.Join(dir, main))
		args = []string{"--profile", "*"}
	case slices.Contains(overrides, name):
		if main != "" {
			args = append(args, "-f", filepath.Join(dir, main))
		}
		args = append(args, "-f", "-")
	default:
		args = append(args, "-f", "-")
		for _, o := range overrides {
			if _, err := os.Stat(filepath.Join(dir, o)); err == nil {
				args = append(args, "-f", filepath.Join(dir, o))
				break
			}
		}
	}
	if content == nil && len(all) > 1 {
		r.Problems = append(r.Problems, Problem{Severity: "warning", Message: "This folder has more than one compose file. Compose uses " + main + "."})
	}
	var root yaml.Node
	if err := yaml.Unmarshal(text, &root); err != nil {
		r.Problems = append(r.Problems, yamlProblem(err))
		return r
	}
	o, e, err := run(ctx, dir, content, append(args, "config", "--format", "json")...)
	r.Problems = append(r.Problems, warnings(e, text)...)
	if err != nil {
		p := failure(e, err, &root, text)
		if p.Severity == "warning" {
			// the file itself may still be fine; only a value or an env file is not there yet
			if _, e2, err2 := run(ctx, dir, content, append(args, "config", "--no-interpolate", "--no-env-resolution", "-q")...); err2 != nil {
				p = failure(e2, err2, &root, text)
				p.Severity = "error"
			} else {
				r.Valid = true
			}
			r.Problems = append(r.Problems, p)
			if r.Valid {
				q := quickServices(text)
				r.Services = q
			}
			return r
		}
		r.Problems = append(r.Problems, p)
		return r
	}
	var c config
	if err := json.Unmarshal(o, &c); err != nil {
		r.Problems = append(r.Problems, Problem{Severity: "error", Message: "Compose gave an answer Docky cannot read."})
		return r
	}
	if c.Name != "" {
		r.Project = c.Name
	}
	for n, v := range c.Services {
		s := Service{Name: n, Image: v.Image, Build: len(v.Build) > 0 && string(v.Build) != "null", Profiles: v.Profiles, NetworkMode: v.NetworkMode}
		for _, p := range v.Ports {
			from, to, ok := strings.Cut(p.Published, "-")
			a, err := strconv.Atoi(from)
			b := a
			if ok {
				b, _ = strconv.Atoi(to)
			}
			if err != nil || b < a || b-a > 1000 {
				continue
			}
			for ; a <= b; a++ {
				s.Ports = append(s.Ports, Port{IP: p.HostIP, Published: a, Proto: cmpOr(p.Protocol, "tcp"), Line: portLine(&root, n, a)})
			}
		}
		r.Services = append(r.Services, s)
	}
	sort.Slice(r.Services, func(i, j int) bool { return r.Services[i].Name < r.Services[j].Name })
	if len(r.Services) == 0 {
		r.Problems = append(r.Problems, Problem{Severity: "error", Message: "There are no services in this file."})
		return r
	}
	r.Valid = true
	return r
}

func quickServices(text []byte) []Service {
	var s short
	yaml.Unmarshal(text, &s)
	var l []Service
	for n, v := range s.Services {
		l = append(l, Service{Name: n, Image: v.Image, Build: v.Build.Kind != 0, Profiles: v.Profiles, NetworkMode: v.NetworkMode})
	}
	sort.Slice(l, func(i, j int) bool { return l[i].Name < l[j].Name })
	return l
}

var yamlLine = regexp.MustCompile(`line (\d+)`)

func yamlProblem(err error) Problem {
	m := err.Error()
	p := Problem{Severity: "error"}
	if x := yamlLine.FindStringSubmatch(m); x != nil {
		n, _ := strconv.Atoi(x[1])
		p.Line = &n
	}
	m = regexp.MustCompile(`(?s)^.*?line \d+(, column \d+)?: `).ReplaceAllString(m, "")
	p.Message = strings.TrimSpace(strings.TrimPrefix(m, "yaml: "))
	return p
}

var (
	logLine  = regexp.MustCompile(`level=(warning|error) msg=("(?:[^"\\]|\\.)*")`)
	unset    = regexp.MustCompile(`The "?([A-Za-z_][A-Za-z0-9_]*)"? variable is not set`)
	required = regexp.MustCompile(`required variable ([A-Za-z_][A-Za-z0-9_]*) is missing a value(?:: (.*))?`)
	envFile  = regexp.MustCompile(`env file (\S+) not found`)
	inFile   = regexp.MustCompile(`^validating [^:]*: `)
	dotted   = regexp.MustCompile(`^(services|volumes|networks|configs|secrets)((?:\.[A-Za-z0-9_-]+|\[\d+\]|\.\[\d+\])*)[ :]+`)
	quoted   = regexp.MustCompile(`service "([^"]+)"`)
)

func lineOf(text []byte, want string) *int {
	for i, l := range strings.Split(string(text), "\n") {
		if strings.Contains(l, want) && !strings.HasPrefix(strings.TrimSpace(l), "#") {
			n := i + 1
			return &n
		}
	}
	return nil
}

func warnings(stderr, text []byte) []Problem {
	var out []Problem
	seen := map[string]bool{}
	for _, m := range logLine.FindAllSubmatch(stderr, -1) {
		msg, err := strconv.Unquote(string(m[2]))
		if err != nil || seen[msg] {
			continue
		}
		seen[msg] = true
		p := Problem{Severity: "warning", Message: msg}
		if v := unset.FindStringSubmatch(msg); v != nil {
			p.Message = v[1] + " has no value, so it is left empty. Set it in the .env file."
			if p.Line = lineOf(text, "${"+v[1]); p.Line == nil {
				p.Line = lineOf(text, "$"+v[1])
			}
		} else if strings.Contains(msg, "`version` is obsolete") {
			p.Message, p.Line = "The version line is not used any more and can go.", lineOf(text, "version:")
		}
		out = append(out, p)
	}
	return out
}

// failure turns what Compose wrote into one problem with a line, if it can be found.
func failure(stderr []byte, err error, root *yaml.Node, text []byte) Problem {
	var lines []string
	for _, l := range strings.Split(string(stderr), "\n") {
		if l = strings.TrimSpace(l); l != "" && !strings.HasPrefix(l, "time=") {
			lines = append(lines, l)
		}
	}
	if len(lines) == 0 {
		return Problem{Severity: "error", Message: err.Error()}
	}
	m := strings.Join(lines, " ")
	if v := required.FindStringSubmatch(m); v != nil {
		p := Problem{Severity: "warning", Message: v[1] + " needs a value. Set it in the .env file.", Line: lineOf(text, "${"+v[1])}
		if v[2] != "" {
			p.Message += " " + v[2]
		}
		return p
	}
	if v := envFile.FindStringSubmatch(m); v != nil {
		return Problem{Severity: "warning", Message: "The env file " + filepath.Base(v[1]) + " does not exist yet.", Line: lineOf(text, filepath.Base(v[1])), Missing: v[1]}
	}
	m = strings.TrimSuffix(inFile.ReplaceAllString(m, ""), ": invalid compose project")
	p := Problem{Severity: "error", Message: m}
	if yamlLine.MatchString(m) {
		y := yamlProblem(errors.New(m))
		return y
	}
	if v := dotted.FindStringSubmatch(m); v != nil {
		path := v[1] + v[2]
		if last := path[strings.LastIndexByte(path, '.')+1:]; strings.HasSuffix(m, " false schema") {
			p.Message = "Unknown key " + last + "."
		} else if x := extraKey.FindStringSubmatch(m); x != nil {
			p.Message = "Unknown key " + x[1] + "."
		} else {
			p.Message = last + strings.ReplaceAll(strings.ReplaceAll(strings.TrimPrefix(m, path), "must be a array", "must be a list"), "must be a mapping", "must be a set of keys with values")
		}
		p.Path = &path
		p.Line = nodeLine(root, strings.FieldsFunc(path, func(r rune) bool { return r == '.' || r == '[' || r == ']' }), m)
	} else if v := quoted.FindStringSubmatch(m); v != nil {
		p.Line = nodeLine(root, []string{"services", v[1]}, m)
	}
	return p
}

var extraKey = regexp.MustCompile(`additional propert(?:y|ies) '([^']+)'`)

// nodeLine walks the YAML as far as the path goes.
func nodeLine(root *yaml.Node, path []string, msg string) *int {
	if len(root.Content) == 0 {
		return nil
	}
	if v := extraKey.FindStringSubmatch(msg); v != nil {
		path = append(path, v[1])
	}
	n, line := root.Content[0], 0
walk:
	for _, k := range path {
		switch n.Kind {
		case yaml.MappingNode:
			for i := 0; i+1 < len(n.Content); i += 2 {
				if n.Content[i].Value == k {
					line, n = n.Content[i].Line, n.Content[i+1]
					continue walk
				}
			}
		case yaml.SequenceNode:
			if i, err := strconv.Atoi(k); err == nil && i < len(n.Content) {
				n = n.Content[i]
				line = n.Line
				continue walk
			}
		}
		break
	}
	if line == 0 {
		return nil
	}
	return &line
}

func portLine(root *yaml.Node, service string, port int) *int {
	if len(root.Content) == 0 {
		return nil
	}
	n := root.Content[0]
	for _, k := range []string{"services", service, "ports"} {
		var next *yaml.Node
		for i := 0; n != nil && n.Kind == yaml.MappingNode && i+1 < len(n.Content); i += 2 {
			if n.Content[i].Value == k {
				next = n.Content[i+1]
			}
		}
		if n = next; n == nil {
			return nil
		}
	}
	for _, c := range n.Content {
		b, _ := yaml.Marshal(c)
		if strings.Contains(string(b), strconv.Itoa(port)) {
			l := c.Line
			return &l
		}
	}
	return nil
}
