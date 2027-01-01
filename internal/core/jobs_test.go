// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.

package core

import (
	"fmt"
	"testing"
)

func TestStoppedStaysStopped(t *testing.T) {
	st := Stack{ID: "x", Services: []Service{{Name: "a"}, {Name: "b"}, {Name: "c"}}}
	c := func(n, state string) Container { return Container{Stack: "x", Service: n, State: state} }
	for _, x := range []struct {
		l    []Container
		want string
	}{
		{[]Container{c("a", "running"), c("b", "exited")}, "[[up -d --no-deps a] [up --no-start --no-deps b]]"},
		{[]Container{c("a", "running"), c("b", "restarting"), c("c", "running")}, "[[up -d]]"},
		{[]Container{c("gone", "running")}, "[]"},
	} {
		s := State{Containers: map[string]Container{}}
		for i, v := range x.l {
			s.Containers[fmt.Sprint(i)] = v
		}
		if got := fmt.Sprint(upArgs(st, s, nil)); got != x.want {
			t.Errorf("%s, want %s", got, x.want)
		}
	}
	if allOf(Stack{Services: []Service{{Name: "a", Profiles: []string{"p"}}}}, []string{"a"}) {
		t.Error("a profile needs its name")
	}
}
