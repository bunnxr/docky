// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.

package web

import (
	"context"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/bunnxr/docky/internal/auth"
	"github.com/bunnxr/docky/internal/compose"
	"github.com/bunnxr/docky/internal/convert"
	"github.com/bunnxr/docky/internal/core"
	"github.com/bunnxr/docky/internal/engine"
	"github.com/bunnxr/docky/internal/files"
	"github.com/bunnxr/docky/internal/store"
)

func (s *Server) routes(m *http.ServeMux) {
	c := s.core
	m.HandleFunc("POST /api/logout", func(w http.ResponseWriter, r *http.Request) {
		if err := s.auth.Logout(r); err != nil {
			refuse(w, err)
			return
		}
		send(w, 204, nil)
	})
	m.HandleFunc("PUT /api/account", s.account)
	m.HandleFunc("PUT /api/settings", s.settings)
	m.HandleFunc("GET /api/state", func(w http.ResponseWriter, _ *http.Request) { send(w, 200, c.Snapshot()) })
	m.HandleFunc("POST /api/rescan", func(w http.ResponseWriter, _ *http.Request) { c.Rescan(); send(w, 204, nil) })
	m.HandleFunc("GET /api/live", s.live)

	// containers
	for _, verb := range []string{"start", "stop", "restart"} {
		m.HandleFunc("POST /api/hosts/{h}/containers/{c}/"+verb, func(w http.ResponseWriter, r *http.Request) {
			done(w, c.Act(away(r), r.PathValue("h"), r.PathValue("c"), verb, false))
		})
	}
	m.HandleFunc("DELETE /api/hosts/{h}/containers/{c}", func(w http.ResponseWriter, r *http.Request) {
		done(w, c.Act(away(r), r.PathValue("h"), r.PathValue("c"), "remove", r.URL.Query().Get("force") == "true"))
	})
	m.HandleFunc("GET /api/hosts/{h}/containers/{c}/logs", s.olderLogs)
	m.HandleFunc("GET /api/hosts/{h}/containers/{c}/logs/stream", s.logs)
	m.HandleFunc("GET /api/hosts/{h}/containers/{c}/shell", s.shell)

	// stacks
	m.HandleFunc("POST /api/stacks", func(w http.ResponseWriter, r *http.Request) {
		var in struct{ Name, Content string }
		if read(w, r, &in) {
			if err := c.Create(in.Name, in.Content); err != nil {
				refuse(w, err)
				return
			}
			send(w, 201, map[string]string{"id": in.Name})
		}
	})
	m.HandleFunc("DELETE /api/stacks/{s}", func(w http.ResponseWriter, r *http.Request) {
		var in struct{ Confirm string }
		if read(w, r, &in) {
			done(w, c.DeleteStack(r.PathValue("s"), in.Confirm))
		}
	})
	m.HandleFunc("POST /api/validate", func(w http.ResponseWriter, r *http.Request) {
		var in struct{ Name, Path, Content string }
		if !read(w, r, &in) {
			return
		}
		res, err := c.Validate(in.Name, in.Path, in.Content)
		if err != nil {
			refuse(w, err)
			return
		}
		names := []string{}
		for _, v := range res.Services {
			names = append(names, v.Name)
		}
		send(w, 200, map[string]any{"valid": res.Valid, "problems": list(res.Problems), "services": names})
	})
	m.HandleFunc("POST /api/convert", func(w http.ResponseWriter, r *http.Request) {
		var in struct{ Command string }
		if !read(w, r, &in) {
			return
		}
		res, err := convert.Convert(in.Command)
		if err != nil {
			problem(w, 422, "convert_failed", err.Error(), nil)
			return
		}
		send(w, 200, res)
	})

	// jobs
	m.HandleFunc("POST /api/jobs", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			Action string
			Items  []struct {
				Stack    string
				Services []string
			}
		}
		if !read(w, r, &in) {
			return
		}
		var l []core.Item
		for _, x := range in.Items {
			l = append(l, core.Item{Stack: x.Stack, Services: x.Services})
		}
		j, err := c.AddJob(in.Action, l)
		if err != nil {
			refuse(w, err)
			return
		}
		send(w, 202, j)
	})
	m.HandleFunc("POST /api/jobs/{id}/cancel", func(w http.ResponseWriter, r *http.Request) { done(w, c.Cancel(r.PathValue("id"))) })

	// files
	f := func(h func(w http.ResponseWriter, r *http.Request, id string)) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			id := r.PathValue("s")
			if c.Files == nil {
				problem(w, 404, "not_found", "The docker folder is not there.", nil)
				return
			}
			if _, ok := c.Snapshot().Stacks[id]; !ok {
				problem(w, 404, "not_found", "This stack does not exist.", nil)
				return
			}
			h(w, r, id)
		}
	}
	m.HandleFunc("GET /api/stacks/{s}/files", f(func(w http.ResponseWriter, r *http.Request, id string) {
		p := r.URL.Query().Get("path")
		l, more, err := c.Files.List(id, p)
		if err != nil {
			refuse(w, err)
			return
		}
		send(w, 200, map[string]any{"path": p, "entries": l, "truncated": more})
	}))
	m.HandleFunc("GET /api/stacks/{s}/file", f(func(w http.ResponseWriter, r *http.Request, id string) {
		x, err := c.Files.Read(id, r.URL.Query().Get("path"))
		if err != nil {
			refuse(w, err)
			return
		}
		send(w, 200, x)
	}))
	m.HandleFunc("PUT /api/stacks/{s}/file", f(func(w http.ResponseWriter, r *http.Request, id string) {
		var in struct{ Path, Content, Hash, EOL string }
		if !read(w, r, &in) {
			return
		}
		h, ps, err := c.Save(id, in.Path, in.Content, in.Hash, in.EOL)
		if err != nil {
			refuse(w, err)
			return
		}
		send(w, 200, map[string]any{"hash": h, "problems": list(ps)})
	}))
	did := func(w http.ResponseWriter, d files.Done, err error) {
		if err != nil {
			refuse(w, err)
			return
		}
		send(w, 200, d)
	}
	m.HandleFunc("POST /api/stacks/{s}/files", f(func(w http.ResponseWriter, r *http.Request, id string) {
		var in struct{ Path string }
		if read(w, r, &in) {
			d, err := c.Files.MakeDir(id, in.Path)
			did(w, d, err)
		}
	}))
	m.HandleFunc("PUT /api/stacks/{s}/upload", f(func(w http.ResponseWriter, r *http.Request, id string) {
		v := r.URL.Query()
		d, err := c.Upload(id, v.Get("path"), r.Body, r.ContentLength, v.Get("replace") == "1")
		did(w, d, err)
	}))
	m.HandleFunc("POST /api/stacks/{s}/files/rename", f(func(w http.ResponseWriter, r *http.Request, id string) {
		var in struct {
			From, To, Prune string
			Replace         bool
		}
		if read(w, r, &in) {
			d, err := c.MoveFile(id, in.From, in.To, in.Replace, in.Prune)
			did(w, d, err)
		}
	}))
	m.HandleFunc("POST /api/stacks/{s}/files/copy", f(func(w http.ResponseWriter, r *http.Request, id string) {
		var in struct{ From, To string }
		if read(w, r, &in) {
			d, err := c.CopyFile(id, in.From, in.To)
			did(w, d, err)
		}
	}))
	m.HandleFunc("POST /api/stacks/{s}/files/restore", f(func(w http.ResponseWriter, r *http.Request, id string) {
		var in struct {
			Trash, Path string
			Replace     bool
		}
		if read(w, r, &in) {
			d, err := c.RestoreFile(id, in.Trash, in.Path, in.Replace)
			did(w, d, err)
		}
	}))
	m.HandleFunc("DELETE /api/stacks/{s}/files", f(func(w http.ResponseWriter, r *http.Request, id string) {
		var in struct{ Path, Prune string }
		if read(w, r, &in) {
			d, err := c.BinFile(id, in.Path, in.Prune)
			did(w, d, err)
		}
	}))
	m.HandleFunc("GET /api/stacks/{s}/history", f(func(w http.ResponseWriter, r *http.Request, id string) {
		send(w, 200, c.Files.Versions(id, r.URL.Query().Get("path")))
	}))
	m.HandleFunc("GET /api/stacks/{s}/history/{id}", f(func(w http.ResponseWriter, r *http.Request, id string) {
		t, err := c.Files.Version(id, r.URL.Query().Get("path"), r.PathValue("id"))
		if err != nil {
			refuse(w, err)
			return
		}
		send(w, 200, map[string]string{"content": t})
	}))

	m.HandleFunc("POST /api/updates/check", func(w http.ResponseWriter, r *http.Request) { c.CheckUpdates(away(r)); send(w, 204, nil) })

	// disk
	m.HandleFunc("GET /api/hosts/{h}/disk", func(w http.ResponseWriter, r *http.Request) {
		d, err := c.Disk(r.Context(), r.PathValue("h"))
		if err != nil {
			refuse(w, err)
			return
		}
		send(w, 200, d)
	})
	m.HandleFunc("POST /api/hosts/{h}/cleanup", func(w http.ResponseWriter, r *http.Request) {
		var in core.Junk
		if !read(w, r, &in) {
			return
		}
		l, err := c.CleanUp(away(r), r.PathValue("h"), in)
		if err != nil {
			refuse(w, err)
			return
		}
		send(w, 200, map[string]any{"results": l})
	})

	// hosts
	m.HandleFunc("POST /api/hosts/test", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			ID string
			core.HostInput
		}
		if !read(w, r, &in) {
			return
		}
		t := time.Now()
		v, err := c.TestHost(in.ID, in.HostInput)
		if err != nil {
			send(w, 200, map[string]any{"ok": false, "error": err.Error()})
			return
		}
		send(w, 200, map[string]any{"ok": true, "engine": v, "ms": time.Since(t).Milliseconds()})
	})
	save := func(w http.ResponseWriter, r *http.Request) {
		var in core.HostInput
		if !read(w, r, &in) {
			return
		}
		id, err := c.SaveHost(r.PathValue("h"), in)
		if err != nil {
			refuse(w, err)
			return
		}
		send(w, 200, map[string]string{"id": id})
	}
	m.HandleFunc("POST /api/hosts", save)
	m.HandleFunc("PUT /api/hosts/{h}", save)
	m.HandleFunc("DELETE /api/hosts/{h}", func(w http.ResponseWriter, r *http.Request) { done(w, c.RemoveHost(r.PathValue("h"))) })
}

func list(p []compose.Problem) []compose.Problem {
	if p == nil {
		return []compose.Problem{}
	}
	return p
}

// away lets an action finish when the page is closed in the middle of it.
func away(r *http.Request) context.Context { return context.WithoutCancel(r.Context()) }

func done(w http.ResponseWriter, err error) {
	if err != nil {
		refuse(w, err)
		return
	}
	send(w, 204, nil)
}

func (s *Server) account(w http.ResponseWriter, r *http.Request) {
	var in struct{ CurrentPassword, NewPassword string }
	if !read(w, r, &in) {
		return
	}
	if utf8.RuneCountInString(in.NewPassword) < auth.MinLength {
		problem(w, 400, "bad_request", auth.ErrShort.Error(), nil)
		return
	}
	if !s.checked(w, r, in.CurrentPassword) {
		return
	}
	// this tab stays logged in, all others are out
	if err := s.auth.Change(in.NewPassword); err != nil {
		refuse(w, err)
		return
	}
	s.enter(w)
}

func (s *Server) settings(w http.ResponseWriter, r *http.Request) {
	var in struct {
		CurrentPassword string
		AuthEnabled     *bool
		HomeView        *string
	}
	if !read(w, r, &in) {
		return
	}
	if in.HomeView != nil && *in.HomeView != "stacks" && *in.HomeView != "containers" {
		problem(w, 400, "bad_request", "Choose stacks or containers.", nil)
		return
	}
	if in.AuthEnabled != nil && !s.checked(w, r, in.CurrentPassword) {
		return
	}
	on := in.AuthEnabled
	if err := s.store.Update(func(d *store.Data) {
		if in.HomeView != nil {
			d.Settings.HomeView = *in.HomeView
		}
		if on != nil {
			d.Settings.AuthEnabled = *on
			d.Settings.AllowedHosts = nil
			if !*on {
				d.Settings.AllowedHosts = []string{strings.ToLower(hostName(r.Host))} // the name in use keeps working
			}
		}
	}); err != nil {
		refuse(w, err)
		return
	}
	s.core.Refresh()
	if on != nil && *on {
		s.end("")  // pages opened without a login
		s.enter(w) // this tab stays in
		return
	}
	send(w, 204, nil)
}

// olderLogs gives lines before a time. Docker cuts to the last lines before it looks at the end time,
// so a window of time is asked for, larger each time until there are enough.
func (s *Server) olderLogs(w http.ResponseWriter, r *http.Request) {
	v, cl, err := s.core.Container(r.PathValue("h"), r.PathValue("c"))
	if err != nil {
		refuse(w, err)
		return
	}
	before, err := time.Parse(time.RFC3339Nano, r.URL.Query().Get("before"))
	if err != nil {
		problem(w, 400, "bad_request", "The time cannot be read.", nil)
		return
	}
	const limit = 500
	var keep []engine.Line
	more := false
	for _, back := range []time.Duration{5 * time.Minute, time.Hour, 24 * time.Hour, 0} {
		q := url.Values{"until": {stamp(before)}}
		if back > 0 {
			q.Set("since", stamp(before.Add(-back)))
		}
		keep, more = nil, back > 0
		body, err := cl.Logs(r.Context(), v.ID, q)
		if err != nil {
			problem(w, 502, "docker_error", err.Error(), nil)
			return
		}
		engine.ReadLogs(body, v.TTY(), func(l engine.Line) error {
			if t, err := time.Parse(time.RFC3339Nano, l[0]); err == nil && !t.Before(before) {
				return nil
			}
			keep = append(keep, l)
			if len(keep) > 2*limit {
				keep, more = append(keep[:0:0], keep[len(keep)-limit:]...), true
			}
			return nil
		})
		body.Close()
		if len(keep) >= limit {
			if len(keep) > limit {
				keep, more = keep[len(keep)-limit:], true
			}
			break
		}
	}
	if keep == nil {
		keep = []engine.Line{}
	}
	send(w, 200, map[string]any{"lines": keep, "more": more})
}

func stamp(t time.Time) string {
	return strconv.FormatInt(t.Unix(), 10) + "." + strings.Repeat("0", 9-len(strconv.Itoa(t.Nanosecond()))) + strconv.Itoa(t.Nanosecond())
}
