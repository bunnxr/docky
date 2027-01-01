// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.

// Package convert turns a docker run command into a compose file. It never runs anything.
package convert

import (
	"fmt"
	"regexp"
	"strings"

	"go.yaml.in/yaml/v4"
)

type Warning struct {
	Flag    string `json:"flag"`
	Message string `json:"message"`
}

type Result struct {
	Name     string    `json:"name"`
	Compose  string    `json:"compose"`
	Warnings []Warning `json:"warnings"`
}

type word struct {
	s      string
	single bool // had a $ inside single quotes, which the shell leaves alone
}

var (
	prompt = regexp.MustCompile(`^\s*(?:[$#>]\s+)?`)
	pwd    = regexp.MustCompile(`\$\(pwd\)|\$\{?PWD\}?|%cd%|\$\{?pwd\}?`)
	subst  = regexp.MustCompile("\\$\\([^)]*\\)|`[^`]*`")
	envVar = regexp.MustCompile(`(^|[^$])\$\{?([A-Za-z_][A-Za-z0-9_]*)`)
)

// split reads the command like a shell. The rest is what came after the first command.
func split(in string) (out []word, rest string, err error) {
	in = strings.ReplaceAll(in, "\r\n", "\n")
	// line ends: \ for a shell, ^ for cmd, ` for PowerShell
	in = regexp.MustCompile("[ \t]*[\\\\^`][ \t]*\n[ \t]*").ReplaceAllString(in, " ")
	in = prompt.ReplaceAllString(strings.TrimSpace(in), "")
	var b strings.Builder
	has, lit := false, false
	end := func() {
		if has {
			out = append(out, word{b.String(), lit})
		}
		b.Reset()
		has, lit = false, false
	}
	r := []rune(in)
	for i := 0; i < len(r); i++ {
		switch c := r[i]; {
		case c == '\'':
			has = true
			j := i + 1
			for ; j < len(r) && r[j] != '\''; j++ {
				if r[j] == '$' {
					b.WriteRune('$')
				}
				b.WriteRune(r[j])
			}
			if j >= len(r) {
				return nil, "", fmt.Errorf("A single quote is not closed.")
			}
			i = j
		case c == '"':
			has = true
			j := i + 1
			for ; j < len(r) && r[j] != '"'; j++ {
				if r[j] == '\\' && j+1 < len(r) && strings.ContainsRune("\"\\$`\n", r[j+1]) {
					j++
					if r[j] == '$' {
						b.WriteRune('$')
					}
				}
				b.WriteRune(r[j])
			}
			if j >= len(r) {
				return nil, "", fmt.Errorf("A double quote is not closed.")
			}
			i = j
		case c == '\\' && i+1 < len(r):
			has = true
			i++
			if r[i] == '$' {
				b.WriteRune('$')
			}
			b.WriteRune(r[i])
		case c == '$' && i+1 < len(r) && r[i+1] == '(':
			has = true
			for ; i < len(r) && r[i] != ')'; i++ {
				b.WriteRune(r[i])
			}
			b.WriteRune(')')
		case c == '#' && !has:
			for i < len(r) && r[i] != '\n' {
				i++
			}
			i--
		case c == ' ' || c == '\t':
			end()
		case c == '\n':
			end()
			if len(out) > 2 {
				return out, strings.TrimSpace(string(r[i:])), nil
			}
		case c == ';' || c == '|' || c == '&' || c == '>' && !has:
			end()
			return out, strings.TrimSpace(string(r[i:])), nil
		default:
			has = true
			b.WriteRune(c)
		}
	}
	end()
	return out, "", nil
}

// kinds: b is a switch, l a list, s one value, i is dropped without a word, w dropped with a warning (W takes a value)
type flag struct{ kind, key string }

var flags = map[string]flag{
	"name": {"s", "container_name"}, "publish": {"l", "ports"}, "expose": {"l", "expose"}, "volume": {"l", "volumes"}, "mount": {"s", "!mount"}, "tmpfs": {"l", "tmpfs"},
	"env": {"s", "!env"}, "env-file": {"l", "env_file"}, "label": {"s", "!label"}, "label-file": {"l", "label_file"},
	"network": {"s", "!network"}, "net": {"s", "!network"}, "network-alias": {"s", "!alias"}, "net-alias": {"s", "!alias"}, "ip": {"s", "!ip"}, "ip6": {"s", "!ip6"}, "link-local-ip": {"s", "!linklocal"},
	"restart": {"s", "restart"}, "user": {"s", "user"}, "workdir": {"s", "working_dir"}, "hostname": {"s", "hostname"}, "domainname": {"s", "domainname"}, "entrypoint": {"s", "!entrypoint"},
	"interactive": {"b", "stdin_open"}, "tty": {"b", "tty"}, "init": {"b", "init"}, "privileged": {"b", "privileged"}, "read-only": {"b", "read_only"},
	"cap-add": {"l", "cap_add"}, "cap-drop": {"l", "cap_drop"}, "security-opt": {"l", "security_opt"}, "device": {"l", "devices"}, "device-cgroup-rule": {"l", "device_cgroup_rules"}, "group-add": {"l", "group_add"}, "gpus": {"s", "!gpus"}, "runtime": {"s", "runtime"},
	"memory": {"s", "mem_limit"}, "memory-reservation": {"s", "mem_reservation"}, "memory-swap": {"s", "memswap_limit"}, "memory-swappiness": {"n", "mem_swappiness"}, "cpus": {"n", "cpus"}, "cpu-shares": {"n", "cpu_shares"}, "cpuset-cpus": {"s", "cpuset"},
	"cpu-period": {"n", "cpu_period"}, "cpu-quota": {"n", "cpu_quota"}, "cpu-rt-period": {"n", "cpu_rt_period"}, "cpu-rt-runtime": {"n", "cpu_rt_runtime"}, "pids-limit": {"n", "pids_limit"}, "shm-size": {"s", "shm_size"}, "ulimit": {"s", "!ulimit"},
	"blkio-weight": {"n", "!blkio.weight"}, "blkio-weight-device": {"s", "!blkiodev.weight_device"}, "device-read-bps": {"s", "!blkiodev.device_read_bps"}, "device-write-bps": {"s", "!blkiodev.device_write_bps"}, "device-read-iops": {"s", "!blkiodev.device_read_iops"}, "device-write-iops": {"s", "!blkiodev.device_write_iops"},
	"dns": {"l", "dns"}, "dns-option": {"l", "dns_opt"}, "dns-opt": {"l", "dns_opt"}, "dns-search": {"l", "dns_search"}, "add-host": {"l", "extra_hosts"}, "sysctl": {"s", "!sysctl"}, "mac-address": {"s", "mac_address"}, "link": {"l", "external_links"}, "volumes-from": {"s", "!volumesfrom"},
	"health-cmd": {"s", "!health.test"}, "health-interval": {"s", "!health.interval"}, "health-timeout": {"s", "!health.timeout"}, "health-retries": {"n", "!health.retries"}, "health-start-period": {"s", "!health.start_period"}, "health-start-interval": {"s", "!health.start_interval"}, "no-healthcheck": {"b", "!nohealth"},
	"log-driver": {"s", "!log.driver"}, "log-opt": {"s", "!logopt"},
	"pid": {"s", "pid"}, "ipc": {"s", "ipc"}, "uts": {"s", "uts"}, "userns": {"s", "userns_mode"}, "cgroupns": {"s", "cgroup"}, "cgroup-parent": {"s", "cgroup_parent"}, "oom-kill-disable": {"b", "oom_kill_disable"}, "oom-score-adj": {"n", "oom_score_adj"}, "storage-opt": {"s", "!storage"}, "annotation": {"s", "!annotation"}, "isolation": {"s", "isolation"}, "use-api-socket": {"b", "use_api_socket"},
	"stop-signal": {"s", "stop_signal"}, "stop-timeout": {"s", "!stoptimeout"}, "platform": {"s", "platform"}, "pull": {"s", "pull_policy"},
	"detach": {"i", ""}, "sig-proxy": {"i", ""}, "quiet": {"i", ""}, "detach-keys": {"I", ""}, "disable-content-trust": {"i", ""}, "help": {"i", ""},
	"rm":              {"w", "Compose keeps a stopped container until you delete it."},
	"publish-all":     {"w", "Write the ports you want to reach under ports."},
	"attach":          {"W", "Compose shows the output in the logs."},
	"cidfile":         {"W", "Compose does not write the container ID to a file."},
	"volume-driver":   {"W", "Set the driver for each volume at the end of the file."},
	"cpuset-mems":     {"W", "Compose has no setting for this."},
	"kernel-memory":   {"W", "Docker does not support this any more."},
	"umask":           {"W", "Compose has no setting for this."},
	"cpu-count":       {"W", "This is only for Windows containers."},
	"cpu-percent":     {"W", "This is only for Windows containers."},
	"io-maxbandwidth": {"W", "This is only for Windows containers."}, "io-maxiops": {"W", "This is only for Windows containers."},
}

var shorts = map[rune]string{'p': "publish", 'v': "volume", 'e': "env", 'l': "label", 'u': "user", 'w': "workdir", 'h': "hostname", 'i': "interactive", 't': "tty", 'd': "detach", 'm': "memory", 'c': "cpu-shares", 'P': "publish-all", 'a': "attach", 'q': "quiet"}

var order = []string{"image", "container_name", "hostname", "domainname", "restart", "platform", "pull_policy", "entrypoint", "command", "user", "working_dir", "network_mode", "networks", "ports", "expose", "environment", "env_file", "volumes", "tmpfs", "volumes_from"}

// yaml with a fixed order of keys
type doc struct {
	keys []string
	m    map[string]any
}

func (d *doc) set(k string, v any) {
	if d.m == nil {
		d.m = map[string]any{}
	}
	if _, ok := d.m[k]; !ok {
		d.keys = append(d.keys, k)
	}
	d.m[k] = v
}
func (d *doc) sub(k string) *doc {
	if x, ok := d.m[k].(*doc); ok {
		return x
	}
	x := &doc{}
	d.set(k, x)
	return x
}
func (d *doc) add(k string, v any) { l, _ := d.m[k].([]any); d.set(k, append(l, v)) }

type number string // written without quotes
type forced string // always in double quotes

func node(v any) *yaml.Node {
	switch x := v.(type) {
	case *doc:
		n := &yaml.Node{Kind: yaml.MappingNode, Tag: "!!map"}
		for _, k := range x.keys {
			n.Content = append(n.Content, node(k), node(x.m[k]))
		}
		return n
	case []any:
		n := &yaml.Node{Kind: yaml.SequenceNode, Tag: "!!seq"}
		for _, e := range x {
			n.Content = append(n.Content, node(e))
		}
		return n
	case bool:
		return &yaml.Node{Kind: yaml.ScalarNode, Tag: "!!bool", Value: fmt.Sprint(x)}
	case number:
		return &yaml.Node{Kind: yaml.ScalarNode, Value: string(x)}
	case forced:
		return &yaml.Node{Kind: yaml.ScalarNode, Tag: "!!str", Value: string(x), Style: yaml.DoubleQuotedStyle}
	case nil:
		return &yaml.Node{Kind: yaml.ScalarNode, Tag: "!!null"}
	}
	n := &yaml.Node{}
	n.SetString(fmt.Sprint(v))
	// words a YAML reader could take for something else
	if regexp.MustCompile(`(?i)^(y|n|yes|no|on|off|true|false|null|~|[-+.\d][\d_.:eExXoO+-]*)$`).MatchString(n.Value) {
		n.Style = yaml.DoubleQuotedStyle
	}
	return n
}

var isNumber = regexp.MustCompile(`^-?\d+(\.\d+)?$`)
var notName = regexp.MustCompile(`[^a-z0-9_-]+`)

// Convert reads one docker run command.
func Convert(in string) (*Result, error) {
	ws, rest, err := split(in)
	if err != nil {
		return nil, err
	}
	res := &Result{Warnings: []Warning{}}
	warn := func(f, m string) { res.Warnings = append(res.Warnings, Warning{f, m}) }
	i := 0
	is := func(s string) bool { return i < len(ws) && ws[i].s == s }
	if is("sudo") {
		i++
	}
	if !is("docker") && !is("podman") {
		return nil, fmt.Errorf("Start with docker run.")
	}
	i++
	if is("container") {
		i++
	}
	if !is("run") && !is("create") {
		return nil, fmt.Errorf("Only docker run can be turned into a compose file.")
	}
	i++
	s, top, health, logs, blkio := &doc{}, &doc{}, &doc{}, &doc{}, &doc{}
	nets := []string{}
	netOpt := map[string]any{}
	vols := &doc{}
	multi := ""
	value := func(v string) string {
		if m := subst.FindString(pwd.ReplaceAllString(v, ".")); m != "" {
			multi = m
		}
		return v
	}
	addVolume := func(v string) {
		v = pwd.ReplaceAllString(v, ".")
		src, _, two := strings.Cut(v, ":")
		if len(src) == 1 && len(v) > 2 && (v[2] == '\\' || v[2] == '/') && strings.Count(v, ":") > 1 {
			s.add("volumes", v) // C:\path
			return
		}
		if !two {
			warn("-v "+v, "It has no name, so the data is hard to find again. Write ./data:"+v+" to keep it in this folder.")
		} else if !strings.ContainsAny(src[:min(1, len(src))], "/.~$") {
			vols.set(src, nil)
		} else if !strings.HasPrefix(src, "/") && !strings.HasPrefix(src, ".") && !strings.HasPrefix(src, "~") && !strings.HasPrefix(src, "$") {
			v = "./" + v
		}
		s.add("volumes", v)
	}
	kv := func(k, v string) {
		a, b, ok := strings.Cut(v, "=")
		d := s.sub(k)
		if !ok {
			if k == "environment" {
				d.set(a, nil)
			} else {
				d.set(a, forced(""))
			}
			return
		}
		d.set(a, b)
	}
	apply := func(name, f, v string, on bool) error {
		fl := flags[name]
		switch fl.kind {
		case "i", "I":
			return nil
		case "w", "W":
			if on {
				warn(f, fl.key)
			}
			return nil
		case "b":
			if fl.key == "!nohealth" {
				if on {
					health.set("disable", true)
				}
			} else if on {
				s.set(fl.key, true)
			}
			return nil
		}
		v = value(v)
		var val any = v
		if fl.kind == "n" && isNumber.MatchString(v) {
			val = number(v)
		}
		key, dot, _ := strings.Cut(fl.key, ".")
		switch key {
		case "ports":
			s.add("ports", forced(v))
		case "expose":
			s.add("expose", forced(v))
		case "volumes":
			addVolume(v)
		case "env_file", "label_file":
			s.add(key, v)
		case "tmpfs":
			s.add("tmpfs", v)
		case "!env":
			kv("environment", v)
		case "!label":
			kv("labels", v)
		case "!sysctl":
			kv("sysctls", v)
		case "!storage":
			kv("storage_opt", v)
		case "!annotation":
			kv("annotations", v)
		case "!network":
			switch {
			case v == "bridge" || v == "default":
			case v == "host" || v == "none" || strings.HasPrefix(v, "container:"):
				s.set("network_mode", v)
			case strings.Contains(v, "="): // long form: name=x,alias=y,ip=z
				for _, p := range strings.Split(v, ",") {
					a, b, _ := strings.Cut(p, "=")
					switch a {
					case "name":
						nets = append(nets, b)
					case "alias":
						l, _ := netOpt["aliases"].([]any)
						netOpt["aliases"] = append(l, b)
					case "ip":
						netOpt["ipv4_address"] = b
					case "ip6":
						netOpt["ipv6_address"] = b
					default:
						warn("--network "+p, "Add it to the network by hand.")
					}
				}
			default:
				nets = append(nets, v)
			}
		case "!alias":
			l, _ := netOpt["aliases"].([]any)
			netOpt["aliases"] = append(l, v)
		case "!ip":
			netOpt["ipv4_address"] = v
		case "!ip6":
			netOpt["ipv6_address"] = v
		case "!linklocal":
			l, _ := netOpt["link_local_ips"].([]any)
			netOpt["link_local_ips"] = append(l, v)
		case "!entrypoint":
			if v == "" {
				s.set("entrypoint", forced(""))
			} else {
				s.set("entrypoint", []any{v})
			}
		case "!gpus":
			g := strings.Trim(v, `"`)
			if g == "all" {
				s.set("gpus", "all")
			} else {
				d := &doc{}
				if n, ok := strings.CutPrefix(g, "device="); ok {
					var ids []any
					for _, x := range strings.Split(n, ",") {
						ids = append(ids, forced(x))
					}
					d.set("device_ids", ids)
				} else {
					d.set("count", number(g))
				}
				s.set("gpus", []any{d})
			}
		case "!ulimit":
			n, x, _ := strings.Cut(v, "=")
			a, b, two := strings.Cut(x, ":")
			if two {
				d := &doc{}
				d.set("soft", number(a))
				d.set("hard", number(b))
				s.sub("ulimits").set(n, d)
			} else {
				s.sub("ulimits").set(n, number(a))
			}
		case "!blkio":
			blkio.set(dot, val)
		case "!blkiodev":
			p := strings.LastIndexByte(v, ':')
			if p < 0 {
				return fmt.Errorf("%s needs a device and a value.", f)
			}
			d := &doc{}
			d.set("path", v[:p])
			k := "rate"
			if dot == "weight_device" {
				k = "weight"
			}
			if isNumber.MatchString(v[p+1:]) {
				d.set(k, number(v[p+1:]))
			} else {
				d.set(k, v[p+1:])
			}
			blkio.add(dot, d)
		case "!volumesfrom":
			s.add("volumes_from", "container:"+v)
		case "!health":
			if dot == "test" {
				health.set("test", v)
			} else {
				health.set(dot, val)
			}
		case "!log":
			logs.set(dot, v)
		case "!logopt":
			a, b, _ := strings.Cut(v, "=")
			logs.sub("options").set(a, b)
		case "!stoptimeout":
			s.set("stop_grace_period", v+"s")
		case "!mount":
			d, name, err := mount(v, warn)
			if err != nil {
				return err
			}
			if name != "" {
				vols.set(name, nil)
			}
			s.add("volumes", d)
		default:
			if fl.kind == "l" {
				s.add(key, v)
			} else {
				s.set(key, val)
			}
		}
		return nil
	}
	for ; i < len(ws) && strings.HasPrefix(ws[i].s, "-") && ws[i].s != "-"; i++ {
		w := ws[i].s
		if w == "--" {
			i++
			break
		}
		if strings.HasPrefix(w, "--") {
			name, v, has := strings.Cut(w[2:], "=")
			fl, ok := flags[name]
			if !ok {
				return nil, fmt.Errorf("Docky does not know --%s. Take it out to go on.", name)
			}
			on := true
			if fl.kind == "b" || fl.kind == "i" || fl.kind == "w" {
				on = !has || v == "true" || v == "1"
			} else if !has {
				if i++; i >= len(ws) {
					return nil, fmt.Errorf("--%s needs a value.", name)
				}
				v = ws[i].s
			}
			if err := apply(name, "--"+name, v, on); err != nil {
				return nil, err
			}
			continue
		}
		r := []rune(w[1:])
		for k := 0; k < len(r); k++ {
			name, ok := shorts[r[k]]
			if !ok {
				return nil, fmt.Errorf("Docky does not know -%c. Take it out to go on.", r[k])
			}
			fl := flags[name]
			if fl.kind == "b" || fl.kind == "i" || fl.kind == "w" {
				if err := apply(name, "-"+string(r[k]), "", true); err != nil {
					return nil, err
				}
				continue
			}
			v := strings.TrimPrefix(string(r[k+1:]), "=")
			if v == "" {
				if i++; i >= len(ws) {
					return nil, fmt.Errorf("-%c needs a value.", r[k])
				}
				v = ws[i].s
			}
			if err := apply(name, "-"+string(r[k]), v, true); err != nil {
				return nil, err
			}
			break
		}
	}
	if i >= len(ws) {
		return nil, fmt.Errorf("The image is missing.")
	}
	image := value(ws[i].s)
	s.set("image", image)
	i++
	if i < len(ws) {
		var l []any
		for ; i < len(ws); i++ {
			l = append(l, value(ws[i].s))
		}
		s.set("command", l)
	}
	if rest != "" && strings.Trim(rest, ";&| \n") != "" {
		r := strings.TrimLeft(rest, ";&| \n")
		if len(r) > 40 {
			r = r[:40] + "..."
		}
		warn(r, "Only the first command is used.")
	}
	if len(health.keys) > 0 {
		s.set("healthcheck", health)
	}
	if len(logs.keys) > 0 {
		s.set("logging", logs)
	}
	if len(blkio.keys) > 0 {
		s.set("blkio_config", blkio)
	}
	for _, n := range nets {
		d := &doc{}
		for _, k := range []string{"aliases", "ipv4_address", "ipv6_address", "link_local_ips"} {
			if v, ok := netOpt[k]; ok && n == nets[0] {
				d.set(k, v)
			}
		}
		if len(d.keys) > 0 {
			s.sub("networks").set(n, d)
		} else {
			s.sub("networks").set(n, nil)
		}
		e := &doc{}
		e.set("external", true)
		top.sub("networks").set(n, e)
	}
	if len(nets) == 0 && len(netOpt) > 0 {
		warn("--network-alias or --ip", "It needs a network of its own.")
	}
	// name: from --name, else the last part of the image
	name, _ := s.m["container_name"].(string)
	if name == "" {
		name, _, _ = strings.Cut(image, "@")
		name = name[strings.LastIndexByte(name, '/')+1:]
		name, _, _ = strings.Cut(name, ":")
	}
	name = strings.Trim(notName.ReplaceAllString(strings.ToLower(name), "-"), "-_")
	if name == "" {
		name = "app"
	}
	out := &doc{}
	svc := &doc{}
	for _, k := range order {
		if v, ok := s.m[k]; ok {
			svc.set(k, v)
		}
	}
	for _, k := range s.keys {
		svc.set(k, s.m[k])
	}
	// one network without options is a plain list
	if n, ok := svc.m["networks"].(*doc); ok {
		simple, l := true, []any{}
		for _, k := range n.keys {
			simple = simple && n.m[k] == nil
			l = append(l, k)
		}
		if simple {
			svc.m["networks"] = l
		}
	}
	out.sub("services").set(name, svc)
	if len(vols.keys) > 0 {
		out.set("volumes", vols)
	}
	for _, k := range top.keys {
		out.set(k, top.m[k])
	}
	var b strings.Builder
	enc := yaml.NewEncoder(&b)
	enc.SetIndent(2)
	if err := enc.Encode(node(out)); err != nil {
		return nil, err
	}
	enc.Close()
	res.Name = name
	res.Compose = strings.ReplaceAll(b.String(), ": null\n", ":\n")
	if multi != "" {
		warn(multi, "Compose cannot run a command here. Put the result in the .env file.")
	}
	seen := map[string]bool{}
	for _, m := range envVar.FindAllStringSubmatch(res.Compose, -1) {
		if !seen[m[2]] {
			seen[m[2]] = true
			warn("$"+m[2], "Its value now comes from the .env file next to the compose file.")
		}
	}
	return res, nil
}

func mount(v string, warn func(string, string)) (*doc, string, error) {
	d := &doc{}
	typ, name := "volume", ""
	d.set("type", typ)
	opt := map[string]*doc{"bind": {}, "volume": {}, "tmpfs": {}}
	for _, p := range strings.Split(v, ",") {
		k, x, has := strings.Cut(p, "=")
		switch strings.ToLower(k) {
		case "type":
			typ = x
			d.set("type", x)
		case "source", "src":
			name = pwd.ReplaceAllString(x, ".")
			d.set("source", name)
		case "target", "destination", "dst":
			d.set("target", x)
		case "readonly", "ro":
			if !has || x == "true" || x == "1" {
				d.set("read_only", true)
			}
		case "bind-propagation":
			opt["bind"].set("propagation", x)
		case "volume-nocopy":
			opt["volume"].set("nocopy", !has || x == "true")
		case "volume-subpath":
			opt["volume"].set("subpath", x)
		case "tmpfs-size":
			opt["tmpfs"].set("size", x)
		case "tmpfs-mode":
			opt["tmpfs"].set("mode", number("0"+strings.TrimLeft(x, "0")))
		default:
			warn("--mount "+k, "Add this option by hand.")
		}
	}
	if _, ok := d.m["target"]; !ok {
		return nil, "", fmt.Errorf("--mount needs a target.")
	}
	if o := opt[typ]; o != nil && len(o.keys) > 0 {
		d.set(typ, o)
	}
	if typ != "volume" {
		name = ""
	}
	return d, name, nil
}
