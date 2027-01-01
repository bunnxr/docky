// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.

package auth

import (
	"net/http/httptest"
	"testing"
	"time"

	"github.com/bunnxr/docky/internal/store"
)

func TestLogin(t *testing.T) {
	dir := t.TempDir()
	st, err := store.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	ended := 0
	a := New(st, func(string) { ended++ })
	r := httptest.NewRequest("GET", "/", nil)
	if a.State(r) != "setup" || a.Setup("abc") != ErrShort || a.Setup("äöü!") != nil || a.Setup("other") != ErrDone {
		t.Fatal("setup")
	}
	if a.State(r) != "login" || a.Check("nope") || !a.Check("äöü!") {
		t.Fatal("check")
	}
	key, err := a.Login()
	if err != nil {
		t.Fatal(err)
	}
	ws := httptest.NewRequest("GET", "/", nil)
	ws.Header.Set("Sec-WebSocket-Protocol", "docky, key."+key)
	r.Header.Set(Header, key+"x")
	if a.State(ws) != "ok" || a.State(r) != "login" {
		t.Fatal("keys")
	}
	r.Header.Set(Header, key)
	if a.State(r) != "ok" {
		t.Fatal("not logged in")
	}
	st2, err := store.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	if New(st2, func(string) {}).State(r) != "ok" {
		t.Error("lost after a restart")
	}
	if a.Change("new password") != nil || a.State(r) != "login" || ended != 1 {
		t.Error("old logins have to end when the password changes")
	}
}

func TestSlowDown(t *testing.T) {
	st, _ := store.Open(t.TempDir())
	a := New(st, func(string) {})
	r := httptest.NewRequest("POST", "/", nil)
	for range 20 {
		a.Result(r, false)
	}
	if a.Wait(r) <= 0 {
		t.Error("no wait after 20 wrong passwords")
	}
}

func TestKeyEnds(t *testing.T) {
	st, _ := store.Open(t.TempDir())
	a := New(st, func(string) {})
	a.Setup("abcd")
	key, _ := a.Login()
	r := httptest.NewRequest("GET", "/", nil)
	r.Header.Set(Header, key)
	left := func(d time.Duration) {
		st.Update(func(x *store.Data) { x.Sessions = []store.Session{{Hash: sum(key), Expires: time.Now().Add(d)}} })
	}
	left(time.Minute)
	a.Renew(a.Session(r)) // a page is open
	st.View(func(d *store.Data) {
		if time.Until(d.Sessions[0].Expires) < lifetime-time.Minute {
			t.Error("an open page has to keep its key")
		}
	})
	left(-time.Second)
	a.Renew(sum(key))
	if a.State(r) != "login" {
		t.Error("the key is over")
	}
}
