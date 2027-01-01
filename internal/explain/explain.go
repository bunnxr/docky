// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.

// Package explain says in plain words why something did not start.
// Fixed rules on Docker's own text. What no rule knows is not guessed.
package explain

import (
	"fmt"
	"regexp"
	"strings"
)

type Reason struct {
	Kind  string   `json:"kind"`
	Title string   `json:"title"`
	Fix   string   `json:"fix"`
	Lines []string `json:"lines"`
}

var (
	allocated  = regexp.MustCompile(`Bind for \S*:(\d+) failed: port is already allocated`)
	inUse      = regexp.MustCompile(`(?:failed to bind host port|listen tcp\S*) \S*?:(\d+)(?:/\w+)?: (?:bind: )?address already in use`)
	tag        = regexp.MustCompile(`(?:failed to resolve reference "([^"]+)".*not found|manifest for (\S+) not found|(\S+): not found: manifest unknown)`)
	denied     = regexp.MustCompile(`pull access denied for ([^\s,]+)`)
	variable   = regexp.MustCompile(`required variable (\w+) is missing a value`)
	envFile    = regexp.MustCompile(`env file (\S+) not found`)
	network    = regexp.MustCompile(`network (\S+) declared as external, but could not be found`)
	name       = regexp.MustCompile(`The container name "/?([^"]+)" is already in use`)
	program    = regexp.MustCompile(`exec: "([^"]+)": (?:executable file not found in \$PATH|stat \S+: no such file or directory)`)
	device     = regexp.MustCompile(`error gathering device information while adding custom device "([^"]+)"`)
	source     = regexp.MustCompile(`bind source path does not exist: (\S+)`)
	permission = regexp.MustCompile(`(?i)(?:permission denied|EACCES)`)
	permPath   = regexp.MustCompile(`(?:'|"|\s|^)(/[\w./-]+)`)
)

// Failure explains a failed start from what Docker and Compose wrote. owner names the container that has a port.
func Failure(text string, owner func(port string) string) *Reason {
	if m := allocated.FindStringSubmatch(text); m != nil {
		who := owner(m[1])
		if who == "" {
			return &Reason{Kind: "port", Title: "Port " + m[1] + " is already used by another container", Fix: "Use another port in the compose file, or stop that container."}
		}
		return &Reason{Kind: "port", Title: "Port " + m[1] + " is already used by " + who, Fix: "Use another port in the compose file, or stop " + who + "."}
	}
	if m := inUse.FindStringSubmatch(text); m != nil {
		if who := owner(m[1]); who != "" {
			return &Reason{Kind: "port", Title: "Port " + m[1] + " is already used by " + who, Fix: "Use another port in the compose file, or stop " + who + "."}
		}
		return &Reason{Kind: "port", Title: "Port " + m[1] + " is used by a program outside Docker", Fix: "Use another port in the compose file, or stop that program on the server."}
	}
	if m := denied.FindStringSubmatch(text); m != nil {
		return &Reason{Kind: "image", Title: "The image " + m[1] + " does not exist, or it is private", Fix: "Check the name. For a private image, log in on the server first."}
	}
	if m := tag.FindStringSubmatch(text); m != nil {
		return &Reason{Kind: "image", Title: m[1] + m[2] + m[3] + " does not exist", Fix: "Check the name and the version after the colon."}
	}
	if m := variable.FindStringSubmatch(text); m != nil {
		return &Reason{Kind: "variable", Title: m[1] + " has no value", Fix: "Set it in a file called .env next to the compose file, like " + m[1] + "=something."}
	}
	if m := envFile.FindStringSubmatch(text); m != nil {
		return &Reason{Kind: "path", Title: "The env file " + m[1] + " does not exist", Fix: "Make the file, or take env_file out of the compose file."}
	}
	if m := network.FindStringSubmatch(text); m != nil {
		return &Reason{Kind: "network", Title: "The network " + m[1] + " does not exist yet", Fix: "Make it on the server with: docker network create " + m[1]}
	}
	if m := name.FindStringSubmatch(text); m != nil {
		return &Reason{Kind: "name", Title: "Another container is already called " + m[1], Fix: "Delete that container, or change container_name in the compose file."}
	}
	if m := program.FindStringSubmatch(text); m != nil {
		return &Reason{Kind: "command", Title: "The image has no program called " + m[1], Fix: "Check command and entrypoint in the compose file."}
	}
	if m := device.FindStringSubmatch(text); m != nil {
		return &Reason{Kind: "device", Title: "This machine has no " + m[1], Fix: "Check devices in the compose file, and that the hardware is there."}
	}
	if m := source.FindStringSubmatch(text); m != nil {
		return &Reason{Kind: "path", Title: "The folder " + m[1] + " does not exist", Fix: "Make the folder on the server, or change the path in the compose file."}
	}
	return nil
}

var codes = map[int]string{
	1: "the app reported an error", 2: "the app reported an error", 126: "the program is not allowed to run", 127: "the program was not found",
	134: "the app gave up", 137: "it was killed", 139: "the app crashed", 143: "it was asked to stop",
}

// Crash explains a container that stopped by itself.
func Crash(service string, code int, oom bool, limit int64, log []string) *Reason {
	last := log
	if len(last) > 20 {
		last = last[len(last)-20:]
	}
	if oom {
		r := &Reason{Kind: "memory", Title: service + " used too much memory and was stopped", Fix: "Give it more memory, or find out why it needs so much.", Lines: last}
		if limit > 0 {
			r.Fix = fmt.Sprintf("Its limit is %d MB. Raise mem_limit in the compose file.", limit>>20)
		}
		return r
	}
	for i := len(last) - 1; i >= 0; i-- {
		if !permission.MatchString(last[i]) {
			continue
		}
		where := "its files"
		if m := permPath.FindStringSubmatch(last[i]); m != nil {
			where = m[1]
		}
		return &Reason{Kind: "permission", Title: service + " may not write to " + where, Fix: "Check who owns the folder on the server, and user: in the compose file.", Lines: last}
	}
	what := codes[code]
	if what == "" {
		what = "the app reported an error"
	}
	return &Reason{Kind: "exit", Title: fmt.Sprintf("%s started and stopped again", service), Fix: fmt.Sprintf("Exit code %d: %s. Its last lines are below.", code, what), Lines: last}
}

// Build explains a service that has to be built first.
func Build(service, dir string) *Reason {
	return &Reason{Kind: "build", Title: service + " has to be built first", Fix: "Docky cannot build images. Run this on the server: cd " + dir + " && docker compose build " + service}
}

// Clean takes colour codes out of a log line.
func Clean(s string) string { return ansi.ReplaceAllString(strings.TrimRight(s, "\r"), "") }

var ansi = regexp.MustCompile("\x1b\\[[0-9;?]*[ -/]*[@-~]")
