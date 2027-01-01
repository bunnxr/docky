// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.

// Package web serves the pages, the API and the live connections.
package web

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"log"
	"mime"
	"net"
	"net/http"
	"path"
	"strconv"
	"strings"
	"sync"

	"github.com/bunnxr/docky/internal/auth"
	"github.com/bunnxr/docky/internal/core"
	"github.com/bunnxr/docky/internal/files"
	"github.com/bunnxr/docky/internal/store"
)

type Server struct {
	core  *core.Core
	auth  *auth.Auth
	store *store.Store
	dist  fs.FS
	page  []byte
	cut   int // where the state goes into the page

	mu   sync.Mutex
	open map[string]map[*link]bool // live connections of each session
}

const mark = "<!--state-->"

func New(c *core.Core, st *store.Store, dist fs.FS) (http.Handler, error) {
	s := &Server{core: c, store: st, dist: dist, open: map[string]map[*link]bool{}}
	s.auth = auth.New(st, s.end)
	p, err := fs.ReadFile(dist, "index.html")
	if err != nil {
		return nil, err
	}
	if !credited(dist) {
		return nil, errors.New("this build does not say who made Docky. The line \"Made by @bunnxr\" has to stay, see LICENSE")
	}
	s.page, s.cut = p, bytes.Index(p, []byte(mark))
	m := http.NewServeMux()
	m.HandleFunc("GET /assets/", s.asset)
	m.HandleFunc("GET /favicon.svg", s.asset)
	m.HandleFunc("GET /api/health", func(w http.ResponseWriter, _ *http.Request) { send(w, 200, map[string]bool{"ok": true}) })
	m.HandleFunc("POST /api/setup", s.setup)
	m.HandleFunc("POST /api/login", s.login)
	m.HandleFunc("GET /api/agent", s.attach)
	s.routes(m)
	m.HandleFunc("GET /", s.index)
	cross := http.NewCrossOriginProtection()
	cross.SetDenyHandler(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		problem(w, 403, "cross_origin", "This request came from another site.", nil)
	}))
	return s.guard(cross.Handler(s.forward(m))), nil
}

// credited tells if the pages still say who made Docky.
func credited(dist fs.FS) bool {
	l, _ := fs.Glob(dist, "assets/[ac][ph][pu]*-*.js*") // app and the chunks it shares
	for _, n := range l {
		f, err := dist.Open(n)
		if err != nil {
			continue
		}
		defer f.Close()
		var r io.Reader = f
		if strings.HasSuffix(n, ".gz") {
			if r, err = gzip.NewReader(f); err != nil {
				continue
			}
		}
		if b, _ := io.ReadAll(r); bytes.Contains(b, []byte(`"https://bunnxr.com">@bunnxr</a>`)) {
			return true
		}
	}
	return false
}

// guard runs before everything else.
func (s *Server) guard(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws: wss:; frame-ancestors 'none'; base-uri 'none'")
		if strings.HasPrefix(r.URL.Path, "/assets/") || r.URL.Path == "/favicon.svg" || r.URL.Path == "/api/health" || r.URL.Path == "/api/agent" {
			next.ServeHTTP(w, r)
			return
		}
		state := s.auth.State(r)
		if state == "ok" && !s.hostOK(r) {
			problem(w, 403, "bad_host", "Docky does not know the name "+r.Host+". Open it by its IP address and add the name in Settings, or turn login on.", nil)
			return
		}
		if p := r.URL.Path; strings.HasPrefix(p, "/api/") && p != "/api/setup" && p != "/api/login" && state != "ok" {
			if state == "setup" {
				problem(w, 403, "setup_required", "Choose a password first.", nil)
			} else {
				problem(w, 401, "login_required", "Log in first.", nil)
			}
			return
		}
		if !(r.Method == "PUT" && strings.HasPrefix(r.URL.Path, "/api/stacks/") && strings.HasSuffix(r.URL.Path, "/upload")) {
			r.Body = http.MaxBytesReader(w, r.Body, 2<<20) // uploads go straight to the disk and may be large
		}
		next.ServeHTTP(w, r)
	})
}

// hostOK matters only without login: a hostile site could point its own name at this server.
func (s *Server) hostOK(r *http.Request) bool {
	on, allowed := true, []string(nil)
	s.store.View(func(d *store.Data) { on, allowed = d.Settings.AuthEnabled, d.Settings.AllowedHosts })
	if on {
		return true
	}
	h := strings.ToLower(hostName(r.Host))
	if net.ParseIP(h) != nil || h == "localhost" {
		return true
	}
	for _, a := range allowed {
		if strings.EqualFold(a, h) {
			return true
		}
	}
	return false
}

func hostName(h string) string {
	if x, _, err := net.SplitHostPort(h); err == nil {
		h = x
	}
	return strings.Trim(h, "[]")
}

// ---- answers ----

func send(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Cache-Control", "no-store")
	if v == nil {
		w.WriteHeader(code)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(v)
}

func problem(w http.ResponseWriter, code int, name, msg string, details any) {
	if details == nil {
		details = struct{}{}
	}
	send(w, code, map[string]any{"error": map[string]any{"code": name, "message": msg, "details": details}})
}

var quiet = log.New(io.Discard, "", 0)

var codes = map[string]int{"bad_request": 400, "bad_path": 400, "protected": 403, "not_found": 404, "changed_on_disk": 409, "exists": 409, "busy": 409, "in_use": 409,
	"invalid_compose": 422, "convert_failed": 422, "docker_error": 502, "host_down": 502}

func refuse(w http.ResponseWriter, err error) {
	var e *core.Error
	var ch *files.Changed
	switch {
	case errors.As(err, &e):
		problem(w, codes[e.Code], e.Code, e.Message, e.Details)
	case errors.As(err, &ch):
		problem(w, 409, "changed_on_disk", ch.Error(), map[string]string{"hash": ch.Hash, "content": ch.Content})
	case errors.Is(err, files.ErrPath):
		problem(w, 400, "bad_path", err.Error(), nil)
	case errors.Is(err, files.ErrMissing):
		problem(w, 404, "not_found", err.Error(), nil)
	case errors.Is(err, files.ErrExists), errors.Is(err, files.ErrInside), errors.Is(err, files.ErrGone):
		problem(w, 409, "exists", err.Error(), nil)
	case errors.Is(err, files.ErrLarge):
		problem(w, 413, "too_large", err.Error(), nil)
	case errors.Is(err, files.ErrBinary):
		problem(w, 415, "binary_file", err.Error(), nil)
	default:
		log.Print(err)
		problem(w, 500, "internal", err.Error(), nil)
	}
}

func read(w http.ResponseWriter, r *http.Request, v any) bool {
	if t, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type")); t != "application/json" {
		problem(w, 400, "bad_request", "Send JSON.", nil)
		return false
	}
	d := json.NewDecoder(r.Body)
	d.DisallowUnknownFields()
	if err := d.Decode(v); err != nil {
		var big *http.MaxBytesError
		if errors.As(err, &big) {
			problem(w, 413, "too_large", "This is too large.", nil)
		} else {
			problem(w, 400, "bad_request", "This request cannot be read.", nil)
		}
		return false
	}
	return true
}

// ---- pages ----

var zips = sync.Pool{New: func() any { z, _ := gzip.NewWriterLevel(io.Discard, 5); return z }}

func (s *Server) index(w http.ResponseWriter, r *http.Request) {
	if strings.HasPrefix(r.URL.Path, "/api/") {
		problem(w, 404, "not_found", "There is nothing here.", nil)
		return
	}
	st := s.auth.State(r)
	first := map[string]any{"auth": st}
	if st == "ok" {
		first["state"] = s.core.Snapshot()
	}
	j, err := json.Marshal(first)
	if err != nil {
		http.Error(w, err.Error(), 500)
		return
	}
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Cache-Control", "no-store")
	var out io.Writer = w
	if strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") {
		h.Set("Content-Encoding", "gzip")
		z := zips.Get().(*gzip.Writer)
		defer zips.Put(z)
		z.Reset(w)
		defer z.Close()
		out = z
	}
	if s.cut < 0 {
		out.Write(s.page)
		return
	}
	out.Write(s.page[:s.cut])
	io.WriteString(out, `<script type="application/json" id="docky">`)
	out.Write(j) // the encoder writes <, > and & as \u003c and so on
	io.WriteString(out, `</script>`)
	out.Write(s.page[s.cut+len(mark):])
}

func (s *Server) asset(w http.ResponseWriter, r *http.Request) {
	name := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
	h := w.Header()
	if name == "favicon.svg" {
		h.Set("Cache-Control", "public, max-age=86400")
	} else {
		h.Set("Cache-Control", "public, max-age=31536000, immutable") // the names change with the content
	}
	h.Set("Content-Type", mime.TypeByExtension(path.Ext(name)))
	if b, err := fs.ReadFile(s.dist, name+".gz"); err == nil {
		if strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") {
			h.Set("Content-Encoding", "gzip")
			h.Set("Content-Length", strconv.Itoa(len(b)))
			w.Write(b)
			return
		}
		if z, err := gzip.NewReader(bytes.NewReader(b)); err == nil {
			io.Copy(w, z)
			return
		}
	}
	b, err := fs.ReadFile(s.dist, name)
	if err != nil {
		h.Set("Cache-Control", "no-store")
		http.NotFound(w, r)
		return
	}
	h.Set("Content-Length", strconv.Itoa(len(b)))
	w.Write(b)
}

// ---- login ----

type password struct {
	Password string `json:"password"`
}

func (s *Server) setup(w http.ResponseWriter, r *http.Request) {
	var in password
	if !read(w, r, &in) {
		return
	}
	switch err := s.auth.Setup(in.Password); {
	case errors.Is(err, auth.ErrShort):
		problem(w, 400, "bad_request", err.Error(), nil)
		return
	case errors.Is(err, auth.ErrDone):
		problem(w, 409, "exists", err.Error(), nil)
		return
	case err != nil:
		refuse(w, err)
		return
	}
	s.enter(w)
}

// enter starts a session and sends its key.
func (s *Server) enter(w http.ResponseWriter) {
	k, err := s.auth.Login()
	if err != nil {
		refuse(w, err)
		return
	}
	send(w, 200, map[string]string{"key": k})
}

// checked tells if pw is right, and answers when it is not.
func (s *Server) checked(w http.ResponseWriter, r *http.Request, pw string) bool {
	if d := s.auth.Wait(r); d > 0 {
		sec := int(d.Seconds()) + 1
		w.Header().Set("Retry-After", strconv.Itoa(sec))
		problem(w, 429, "slow_down", "Too many wrong passwords. Try again in "+wait(sec)+".", map[string]int{"seconds": sec})
		return false
	}
	ok := s.auth.Check(pw)
	s.auth.Result(r, ok)
	if !ok {
		problem(w, 401, "wrong_password", auth.ErrWrong.Error(), nil)
	}
	return ok
}

func wait(sec int) string {
	if sec >= 120 {
		return strconv.Itoa((sec+59)/60) + " minutes"
	}
	return strconv.Itoa(sec) + " seconds"
}

func (s *Server) login(w http.ResponseWriter, r *http.Request) {
	var in password
	if !read(w, r, &in) {
		return
	}
	if s.auth.State(r) == "setup" {
		problem(w, 403, "setup_required", "Choose a password first.", nil)
		return
	}
	if !s.checked(w, r, in.Password) {
		return
	}
	s.enter(w)
}

// end closes the live connections of a session that is over.
func (s *Server) end(hash string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for l := range s.open[hash] {
		l.cancel(errEnded)
	}
	delete(s.open, hash)
}

var errEnded = errors.New("session ended")

type link struct{ cancel context.CancelCauseFunc }

// follow gives a context that ends with the session of this request.
func (s *Server) follow(r *http.Request) (context.Context, func()) {
	ctx, cancel := context.WithCancelCause(r.Context())
	h, l := s.auth.Session(r), &link{cancel}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.open[h] == nil {
		s.open[h] = map[*link]bool{}
	}
	s.open[h][l] = true
	return ctx, func() {
		cancel(nil)
		s.mu.Lock()
		defer s.mu.Unlock()
		if delete(s.open[h], l); len(s.open[h]) == 0 {
			delete(s.open, h)
		}
	}
}
