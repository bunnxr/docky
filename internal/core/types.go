// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.

// Package core holds what Docky knows: hosts, stacks, containers and jobs. It keeps that
// current and tells the open pages what changed.
package core

import (
	"time"

	"github.com/bunnxr/docky/internal/compose"
	"github.com/bunnxr/docky/internal/explain"
)

// These are the shapes the frontend gets.

type State struct {
	Boot       string               `json:"boot"`
	Rev        int                  `json:"rev"`
	Hosts      map[string]Host      `json:"hosts"`
	Stacks     map[string]Stack     `json:"stacks"`
	Containers map[string]Container `json:"containers"`
	Jobs       map[string]Job       `json:"jobs"`
	App        App                  `json:"app"`
}

type Host struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Kind     string `json:"kind"`
	Address  string `json:"address"`
	TLS      bool   `json:"tls"`
	State    string `json:"state"` // connecting, up, down
	Error    string `json:"error,omitempty"`
	Engine   string `json:"engine,omitempty"`
	CPUs     int    `json:"cpus,omitempty"`
	MemTotal int64  `json:"memTotal,omitempty"`
	IP       string `json:"ip,omitempty"`
	EngineID string `json:"engineId,omitempty"`
	// only for an agent
	Dir     string `json:"dir,omitempty"`
	Version string `json:"version,omitempty"` // of Docky there
	Note    string `json:"note,omitempty"`    // what is wrong there
}

type Service struct {
	Name     string   `json:"name"`
	Image    string   `json:"image"`
	Build    bool     `json:"build,omitempty"`
	Profiles []string `json:"profiles,omitempty"`
	Ports    []string `json:"ports,omitempty"`
	Network  string   `json:"network,omitempty"`
}

type Stack struct {
	ID        string            `json:"id"`
	File      string            `json:"file"`
	Project   string            `json:"project"`
	Broken    bool              `json:"broken,omitempty"`
	Services  []Service         `json:"services"`
	Problems  []compose.Problem `json:"problems,omitempty"`
	Protected bool              `json:"protected,omitempty"`
	Undo      *UndoInfo         `json:"undo,omitempty"`
	Edited    int               `json:"edited"` // goes up when a file in the folder changes
}

type UndoInfo struct {
	At       time.Time `json:"at"`
	Services []string  `json:"services"`
	Images   []string  `json:"images"`
	Commands []string  `json:"commands"`
}

type Port struct {
	IP        string `json:"ip,omitempty"`
	Host      int    `json:"host"`
	Container int    `json:"container"`
	Proto     string `json:"proto"`
}

type Container struct {
	Host       string `json:"host"`
	ID         string `json:"id"`
	Name       string `json:"name"`
	Image      string `json:"image"`
	ImageID    string `json:"imageId"`
	ImageSize  int64  `json:"imageSize,omitempty"`
	State      string `json:"state"`
	Health     string `json:"health,omitempty"`
	ExitCode   int    `json:"exitCode,omitempty"`
	StartedAt  string `json:"startedAt,omitempty"`
	FinishedAt string `json:"finishedAt,omitempty"`
	CreatedAt  string `json:"createdAt,omitempty"`
	Ports      []Port `json:"ports,omitempty"`
	Network    string `json:"network,omitempty"`
	Project    string `json:"project,omitempty"`
	Service    string `json:"service,omitempty"`
	Stack      string `json:"stack,omitempty"`
	Protected  bool   `json:"protected,omitempty"`
	Update     bool   `json:"update,omitempty"`
	Undone     bool   `json:"undone,omitempty"`
	Kept       string `json:"kept,omitempty"` // the job or stack that keeps its image

	oom    bool
	memory int64
	tty    bool
	dir    string // working_dir label
	oneoff bool
	mounts []mount
	num    string
}

type mount struct{ typ, source, dest string }

type Notice struct {
	ID       string `json:"id"`
	Severity string `json:"severity"`
	Message  string `json:"message"`
}

type App struct {
	Version     string     `json:"version"`
	Compose     string     `json:"compose"`
	Dir         string     `json:"dir"`
	Port        string     `json:"port"`
	Addresses   []string   `json:"addresses"` // where other machines reach this one
	AuthEnabled bool       `json:"authEnabled"`
	HomeView    string     `json:"homeView"`
	Notices     []Notice   `json:"notices"`
	CheckedAt   *time.Time `json:"checkedAt"`
	CheckFailed int        `json:"checkFailed"`
}

type Item struct {
	Stack    string            `json:"stack"`
	Services []string          `json:"services"`
	Apply    bool              `json:"apply,omitempty"` // only what was running
	State    string            `json:"state"`           // queued, pulling, working, done, failed, canceled
	Step     string            `json:"step"`
	P        float64           `json:"p"`
	Rows     map[string]string `json:"rows,omitempty"` // the status shown in each service's row
	Commands []string          `json:"commands"`
	Seconds  float64           `json:"seconds,omitempty"`
	Reason   *explain.Reason   `json:"reason,omitempty"`
	Crash    string            `json:"crash,omitempty"`
	Log      []string          `json:"log"`

	keys map[string]int
}

type Job struct {
	ID         string     `json:"id"`
	Action     string     `json:"action"`
	State      string     `json:"state"` // queued, running, done, failed, canceled
	CreatedAt  time.Time  `json:"createdAt"`
	FinishedAt *time.Time `json:"finishedAt,omitempty"`
	Items      []*Item    `json:"items"`
}
