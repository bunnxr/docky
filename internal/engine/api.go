package engine

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/url"
	"strconv"
	"strings"
	"time"
)

type Port struct {
	IP          string
	PrivatePort int
	PublicPort  int
	Type        string
}

type Listed struct {
	ID      string `json:"Id"`
	Names   []string
	Image   string
	ImageID string
	Created int64
	Ports   []Port
	Labels  map[string]string
	State   string
	Status  string
	SizeRw  int64
}

type Bind struct{ HostIP, HostPort string }

type Mount struct {
	Type, Name, Source, Destination string
	RW                              bool
}

// Container is the part of an inspect answer that Docky uses.
type Container struct {
	ID           string `json:"Id"`
	Name         string
	Created      string
	Image        string
	RestartCount int
	State        struct {
		Status     string
		ExitCode   int
		OOMKilled  bool
		Error      string
		StartedAt  string
		FinishedAt string
		Health     *struct{ Status string }
	}
	Config struct {
		Image  string
		Labels map[string]string
		Tty    bool
	}
	HostConfig struct {
		NetworkMode  string
		PortBindings map[string][]Bind
		Memory       int64
	}
	NetworkSettings struct {
		Ports map[string][]Bind
	}
	Mounts []Mount
}

type Image struct {
	ID          string `json:"Id"`
	RepoTags    []string
	RepoDigests []string
	Created     int64
	Size        int64
	SharedSize  int64
	Containers  int64
}

type Info struct {
	ID       string
	NCPU     int
	MemTotal int64
	Name     string
}

type Event struct {
	Type, Action string
	Actor        struct {
		ID         string
		Attributes map[string]string
	}
}

func (c *Client) Info(ctx context.Context) (i Info, err error) {
	return i, c.do(ctx, "GET", "/info", nil, nil, &i)
}

func (c *Client) Containers(ctx context.Context) (l []Listed, err error) {
	return l, c.do(ctx, "GET", "/containers/json", url.Values{"all": {"1"}}, nil, &l)
}

func (c *Client) Inspect(ctx context.Context, id string) (r Container, err error) {
	err = c.do(ctx, "GET", "/containers/"+url.PathEscape(id)+"/json", nil, nil, &r)
	r.Name = strings.TrimPrefix(r.Name, "/")
	return r, err
}

func (c *Client) Images(ctx context.Context) (l []Image, err error) {
	return l, c.do(ctx, "GET", "/images/json", nil, nil, &l)
}

// Start, Stop and Restart answer 304 when there is nothing to do; that is fine.
func (c *Client) Start(ctx context.Context, id string) error {
	return c.do(ctx, "POST", "/containers/"+id+"/start", nil, nil, nil)
}
func (c *Client) Stop(ctx context.Context, id string) error {
	return c.do(ctx, "POST", "/containers/"+id+"/stop", nil, nil, nil)
}
func (c *Client) Restart(ctx context.Context, id string) error {
	return c.do(ctx, "POST", "/containers/"+id+"/restart", nil, nil, nil)
}
func (c *Client) Remove(ctx context.Context, id string, force bool) error {
	return c.do(ctx, "DELETE", "/containers/"+id, url.Values{"force": {strconv.FormatBool(force)}}, nil, nil)
}
func (c *Client) Tag(ctx context.Context, id, repo, tag string) error {
	return c.do(ctx, "POST", "/images/"+url.PathEscape(id)+"/tag", url.Values{"repo": {repo}, "tag": {tag}}, nil, nil)
}

// RemoveImage never forces: an image that is used stays.
func (c *Client) RemoveImage(ctx context.Context, ref string) error {
	return c.do(ctx, "DELETE", "/images/"+strings.ReplaceAll(url.PathEscape(ref), "%2F", "/"), nil, nil, nil)
}
func (c *Client) PruneBuildCache(ctx context.Context) error {
	return c.do(ctx, "POST", "/build/prune", url.Values{"all": {"1"}}, nil, nil)
}

// Events calls f for every event until the stream ends. ready runs once Docker listens.
func (c *Client) Events(ctx context.Context, ready func(), f func(Event)) error {
	res, err := c.send(ctx, "GET", c.path("/events"), url.Values{"filters": {`{"type":["container","image"]}`}}, nil)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	ready()
	d := json.NewDecoder(res.Body)
	for {
		var e Event
		if err := d.Decode(&e); err != nil {
			return err
		}
		f(e)
	}
}

// Logs opens the raw log stream of a container.
func (c *Client) Logs(ctx context.Context, id string, q url.Values) (io.ReadCloser, error) {
	q.Set("stdout", "1")
	q.Set("stderr", "1")
	q.Set("timestamps", "1")
	res, err := c.send(ctx, "GET", c.path("/containers/"+id+"/logs"), q, nil)
	if err != nil {
		return nil, err
	}
	return res.Body, nil
}

type Stats struct {
	Read     time.Time `json:"read"`
	CPUStats struct {
		CPUUsage struct {
			Total  uint64   `json:"total_usage"`
			PerCPU []uint64 `json:"percpu_usage"`
		} `json:"cpu_usage"`
		System uint64 `json:"system_cpu_usage"`
		Online int    `json:"online_cpus"`
	} `json:"cpu_stats"`
	Memory struct {
		Usage uint64            `json:"usage"`
		Limit uint64            `json:"limit"`
		Stats map[string]uint64 `json:"stats"`
	} `json:"memory_stats"`
	Networks map[string]struct {
		Rx uint64 `json:"rx_bytes"`
		Tx uint64 `json:"tx_bytes"`
	} `json:"networks"`
}

func (c *Client) Stats(ctx context.Context, id string) (s Stats, err error) {
	return s, c.do(ctx, "GET", "/containers/"+id+"/stats", url.Values{"stream": {"0"}, "one-shot": {"1"}}, nil, &s)
}

// Disk is the answer of /system/df.
type Disk struct {
	LayersSize int64
	Images     []Image
	Containers []Listed
	Volumes    []struct {
		Name      string
		UsageData *struct{ Size, RefCount int64 }
	}
	BuildCache []struct {
		ID     string
		Size   int64
		InUse  bool
		Shared bool
	}
}

func (c *Client) Disk(ctx context.Context) (d Disk, err error) {
	return d, c.do(ctx, "GET", "/system/df", nil, nil, &d)
}

// Exec starts a command with a terminal in a container.
func (c *Client) Exec(ctx context.Context, id, user string, cmd []string, cols, rows int) (string, *Stream, error) {
	var r struct{ Id string }
	size := []int{rows, cols}
	err := c.do(ctx, "POST", "/containers/"+id+"/exec", nil, map[string]any{
		"AttachStdin": true, "AttachStdout": true, "AttachStderr": true, "Tty": true, "User": user,
		"Env": []string{"TERM=xterm-256color"}, "Cmd": cmd}, &r)
	if err != nil {
		return "", nil, err
	}
	body := map[string]any{"Tty": true, "Detach": false}
	if c.api != "" && !less(c.api, "1.42") {
		body["ConsoleSize"] = size
	}
	s, err := c.hijack(ctx, "/exec/"+r.Id+"/start", body)
	return r.Id, s, err
}

func (c *Client) ResizeExec(ctx context.Context, id string, cols, rows int) error {
	return c.do(ctx, "POST", "/exec/"+id+"/resize", url.Values{"w": {fmt.Sprint(cols)}, "h": {fmt.Sprint(rows)}}, nil, nil)
}

func (c *Client) ExecCode(ctx context.Context, id string) (int, error) {
	var r struct {
		ExitCode *int
	}
	if err := c.do(ctx, "GET", "/exec/"+id+"/json", nil, nil, &r); err != nil || r.ExitCode == nil {
		return -1, err
	}
	return *r.ExitCode, nil
}
