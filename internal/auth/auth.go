// Package auth is the login: one password, session cookies and a limit on guesses.
package auth

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"golang.org/x/crypto/argon2"

	"github.com/bunnxr/docky/internal/store"
)

const (
	Cookie    = "docky_session"
	MinLength = 4
	lifetime  = 30 * 24 * time.Hour
)

var (
	ErrWrong = errors.New("The password is not right.")
	ErrShort = errors.New("Use at least 4 characters.")
	ErrDone  = errors.New("A password has already been set.")
)

type tries struct {
	n     int
	until time.Time
}

type Auth struct {
	st     *store.Store
	hashMu sync.Mutex // one hash at a time, so logins cannot fill the memory
	mu     sync.Mutex
	failed map[string]*tries
	ended  func(hash string) // called when a session ends
}

func New(st *store.Store, ended func(string)) *Auth {
	return &Auth{st: st, failed: map[string]*tries{}, ended: ended}
}

func (a *Auth) hash(pw string, salt []byte) []byte {
	return argon2.IDKey([]byte(pw), salt, 2, 19*1024, 1, 32)
}

func (a *Auth) encode(pw string) string {
	a.hashMu.Lock()
	defer a.hashMu.Unlock()
	salt := make([]byte, 16)
	rand.Read(salt)
	e := base64.RawStdEncoding
	return fmt.Sprintf("$argon2id$v=19$m=19456,t=2,p=1$%s$%s", e.EncodeToString(salt), e.EncodeToString(a.hash(pw, salt)))
}

// Check tells if pw is the password.
func (a *Auth) Check(pw string) bool {
	var stored string
	a.st.View(func(d *store.Data) { stored = d.Password })
	p := strings.Split(stored, "$")
	if len(p) != 6 {
		return false
	}
	salt, err1 := base64.RawStdEncoding.DecodeString(p[4])
	want, err2 := base64.RawStdEncoding.DecodeString(p[5])
	if err1 != nil || err2 != nil {
		return false
	}
	a.hashMu.Lock()
	defer a.hashMu.Unlock()
	return subtle.ConstantTimeCompare(a.hash(pw, salt), want) == 1
}

// State is "setup", "login" or "ok" for this request.
func (a *Auth) State(r *http.Request) string {
	var has, on bool
	a.st.View(func(d *store.Data) { has, on = d.Password != "", d.Settings.AuthEnabled })
	switch {
	case !has:
		return "setup"
	case !on || a.Session(r) != "":
		return "ok"
	}
	return "login"
}

// Setup sets the first password. It works once.
func (a *Auth) Setup(pw string) error {
	if utf8.RuneCountInString(pw) < MinLength {
		return ErrShort
	}
	h, err := a.encode(pw), ErrDone
	if e := a.st.Update(func(d *store.Data) {
		if d.Password == "" {
			d.Password, err = h, nil
		}
	}); e != nil {
		return e
	}
	return err
}

// Change sets a new password and ends all sessions.
func (a *Auth) Change(pw string) error {
	if utf8.RuneCountInString(pw) < MinLength {
		return ErrShort
	}
	h := a.encode(pw)
	var old []store.Session
	err := a.st.Update(func(d *store.Data) { old, d.Sessions, d.Password = d.Sessions, nil, h })
	for _, s := range old {
		a.ended(s.Hash)
	}
	return err
}

// Wait is how long this address has to wait after too many wrong passwords.
func (a *Auth) Wait(r *http.Request) time.Duration {
	a.mu.Lock()
	defer a.mu.Unlock()
	if t := a.failed[addr(r)]; t != nil {
		return time.Until(t.until)
	}
	return 0
}

// Result counts a wrong password, or forgets earlier ones after a right one.
func (a *Auth) Result(r *http.Request, ok bool) {
	a.mu.Lock()
	defer a.mu.Unlock()
	k := addr(r)
	if ok {
		delete(a.failed, k)
		return
	}
	if len(a.failed) > 1000 {
		for x, t := range a.failed {
			if time.Since(t.until) > time.Hour {
				delete(a.failed, x)
			}
		}
	}
	t := a.failed[k]
	if t == nil {
		t = &tries{}
		a.failed[k] = t
	}
	t.n++
	t.until = time.Now()
	if t.n >= 5 {
		t.until = t.until.Add(min(30*time.Second<<min(t.n-5, 8), 15*time.Minute))
	}
}

func addr(r *http.Request) string {
	h, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return h
}

func sum(token string) string {
	h := sha256.Sum256([]byte(token))
	return hex.EncodeToString(h[:])
}

// Login starts a session.
func (a *Auth) Login(w http.ResponseWriter, r *http.Request) error {
	b := make([]byte, 32)
	rand.Read(b)
	t := base64.RawURLEncoding.EncodeToString(b)
	now := time.Now()
	err := a.st.Update(func(d *store.Data) {
		keep := d.Sessions[:0:0]
		for _, s := range d.Sessions {
			if s.Expires.After(now) {
				keep = append(keep, s)
			}
		}
		if len(keep) > 99 {
			keep = keep[len(keep)-99:]
		}
		d.Sessions = append(keep, store.Session{Hash: sum(t), Expires: now.Add(lifetime)})
	})
	if err == nil {
		setCookie(w, r, t, int(lifetime.Seconds()))
	}
	return err
}

func setCookie(w http.ResponseWriter, r *http.Request, v string, age int) {
	http.SetCookie(w, &http.Cookie{Name: Cookie, Value: v, Path: "/", MaxAge: age, HttpOnly: true, SameSite: http.SameSiteLaxMode,
		Secure: r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https"})
}

// Logout ends this session.
func (a *Auth) Logout(w http.ResponseWriter, r *http.Request) error {
	h := a.Session(r)
	setCookie(w, r, "", -1)
	if h == "" {
		return nil
	}
	err := a.st.Update(func(d *store.Data) {
		keep := d.Sessions[:0:0]
		for _, s := range d.Sessions {
			if s.Hash != h {
				keep = append(keep, s)
			}
		}
		d.Sessions = keep
	})
	a.ended(h)
	return err
}

// Session is the hash of the valid session of a request, or "".
func (a *Auth) Session(r *http.Request) string {
	c, err := r.Cookie(Cookie)
	if err != nil || c.Value == "" {
		return ""
	}
	h, found := sum(c.Value), ""
	a.st.View(func(d *store.Data) {
		for _, s := range d.Sessions {
			if s.Hash == h && s.Expires.After(time.Now()) {
				found = h
			}
		}
	})
	return found
}

// Renew makes a session that is used last longer, at most once a day.
func (a *Auth) Renew(w http.ResponseWriter, r *http.Request) {
	h := a.Session(r)
	if h == "" {
		return
	}
	old := false
	a.st.View(func(d *store.Data) {
		for _, s := range d.Sessions {
			old = old || s.Hash == h && time.Until(s.Expires) < lifetime-24*time.Hour
		}
	})
	if !old {
		return
	}
	c, _ := r.Cookie(Cookie)
	if a.st.Update(func(d *store.Data) {
		next := append([]store.Session(nil), d.Sessions...)
		for i := range next {
			if next[i].Hash == h {
				next[i].Expires = time.Now().Add(lifetime)
			}
		}
		d.Sessions = next
	}) == nil {
		setCookie(w, r, c.Value, int(lifetime.Seconds()))
	}
}
