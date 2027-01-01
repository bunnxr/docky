package auth

import (
	"net/http/httptest"
	"testing"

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
	w := httptest.NewRecorder()
	if err := a.Login(w, r); err != nil {
		t.Fatal(err)
	}
	c := w.Result().Cookies()[0]
	if !c.HttpOnly || c.SameSite == 0 {
		t.Errorf("%+v", c)
	}
	r.AddCookie(c)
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
