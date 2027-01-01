// Docky is a small web app to manage Docker containers and compose stacks.
package main

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/bunnxr/docky/internal/core"
	"github.com/bunnxr/docky/internal/mdns"
	"github.com/bunnxr/docky/internal/store"
	"github.com/bunnxr/docky/internal/web"
	dist "github.com/bunnxr/docky/web"
)

var version = "dev"

func env(k, d string) string {
	if v, ok := os.LookupEnv(k); ok {
		return v
	}
	return d
}

func main() {
	log.SetFlags(0)
	data := env("DOCKY_DATA", "/data")
	if len(os.Args) > 1 {
		switch os.Args[1] {
		case "reset-login":
			if err := store.RequestReset(data); err != nil {
				log.Fatal(err)
			}
			fmt.Println("Done. Now run: docker restart docky\nThen open Docky and choose a new password.")
			return
		case "version":
			fmt.Println(version)
			return
		}
		log.Fatal("Unknown command. There are: reset-login, version")
	}
	if err := run(data); err != nil {
		log.Fatal(err)
	}
}

func run(data string) error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	st, err := store.Open(data)
	if err != nil {
		return err
	}
	c, err := core.New(ctx, st, strings.TrimSuffix(env("DOCKY_DIR", "/docker"), "/"), version)
	if err != nil {
		return err
	}
	var mu sync.Mutex
	name := ""
	local := func() string { mu.Lock(); defer mu.Unlock(); return name }
	files, err := fs.Sub(dist.Dist, "dist")
	if err != nil {
		return err
	}
	h, err := web.New(c, st, files, local)
	if err != nil {
		return err
	}
	srv := &http.Server{Handler: h, ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 2 * time.Minute, ErrorLog: log.New(quiet{}, "", 0)}
	d := &door{srv: srv, core: c, name: local}
	any := false
	for _, a := range strings.Split(env("DOCKY_ADDR", ":80,:5005"), ",") {
		if a = strings.TrimSpace(a); a == "" {
			continue
		}
		if strings.HasSuffix(a, ":80") {
			d.addr = a // opened once it is known that no container wants it
			continue
		}
		l, err := net.Listen("tcp", a)
		if err != nil {
			log.Printf("%s is not free: %v", a, err)
			continue
		}
		any = true
		d.other = a[strings.LastIndexByte(a, ':'):]
		log.Printf("Docky %s listens on %s", version, a)
		go srv.Serve(l)
	}
	if !any && d.addr == "" {
		return errors.New("no address to listen on, see DOCKY_ADDR")
	}
	c.Claims80 = d.claimed
	d.tell()
	c.Start()
	if n := env("DOCKY_NAME", "docky"); n != "" {
		go func() {
			err := mdns.Run(ctx, strings.ToLower(n), func(s string) {
				mu.Lock()
				name = s
				mu.Unlock()
				log.Printf("This network can open Docky at %s", s)
				d.tell()
			})
			if err != nil {
				log.Printf("%s.local is off: %v", n, err)
			}
		}()
	}
	<-ctx.Done()
	end, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	srv.Shutdown(end)
	time.Sleep(50 * time.Millisecond) // the goodbye on the network
	return nil
}

// quiet drops the complaints about browsers that hang up.
type quiet struct{}

func (quiet) Write(b []byte) (int, error) { return len(b), nil }

// door is port 80. Docky has it only while no container wants it.
type door struct {
	srv   *http.Server
	core  *core.Core
	name  func() string
	addr  string
	other string

	mu     sync.Mutex
	l      net.Listener
	last   time.Time
	wanted bool
	timer  *time.Timer
	failed bool
}

func (d *door) claimed(yes bool) {
	if d.addr == "" {
		return
	}
	d.mu.Lock()
	d.wanted = yes
	if yes {
		d.last = time.Now()
		if d.l != nil {
			d.l.Close()
			d.l = nil
			d.mu.Unlock()
			d.tell()
			return
		}
		d.mu.Unlock()
		return
	}
	if d.l == nil && d.timer == nil {
		// not at once: a container may be about to start
		wait := time.Duration(0)
		if !d.last.IsZero() {
			wait = max(0, 3*time.Second-time.Since(d.last))
		}
		d.timer = time.AfterFunc(wait, d.open)
	}
	d.mu.Unlock()
}

func (d *door) open() {
	d.mu.Lock()
	d.timer = nil
	if d.wanted || d.l != nil {
		d.mu.Unlock()
		return
	}
	if left := 3*time.Second - time.Since(d.last); left > 0 {
		d.timer = time.AfterFunc(left, d.open)
		d.mu.Unlock()
		return
	}
	l, err := net.Listen("tcp", d.addr)
	if err != nil {
		if !d.failed {
			log.Printf("%s is not free, so Docky does not use it: %v", d.addr, err)
		}
		d.failed = true
		d.mu.Unlock()
		return
	}
	if d.l == nil && d.last.IsZero() {
		log.Printf("Docky %s listens on %s", version, d.addr)
	}
	d.l, d.failed = l, false
	d.mu.Unlock()
	go d.srv.Serve(l)
	d.tell()
}

// tell shows the address in Settings.
func (d *door) tell() {
	n := d.name()
	if n == "" {
		return
	}
	d.mu.Lock()
	on := d.l != nil
	d.mu.Unlock()
	if !on {
		n += d.other
	}
	d.core.SetAddress("http://" + n)
}
