// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.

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
	"syscall"
	"time"

	"github.com/bunnxr/docky/internal/agent"
	"github.com/bunnxr/docky/internal/core"
	"github.com/bunnxr/docky/internal/leftover"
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
		case "helper": // started by Docky itself, see internal/leftover
			if err := leftover.Main(os.Args[2:]); err != nil {
				log.Fatal(err)
			}
			return
		case "agent":
			if err := runAgent(data); err != nil {
				log.Fatal(err)
			}
			return
		case "version":
			fmt.Println(version)
			return
		}
		log.Fatal("Unknown command. There are: agent, reset-login, version")
	}
	if err := run(data); err != nil {
		log.Fatal(err)
	}
}

func run(data string) error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	c, st, err := open(ctx, data)
	if err != nil {
		return err
	}
	files, err := fs.Sub(dist.Dist, "dist")
	if err != nil {
		return err
	}
	h, err := web.New(c, st, files)
	if err != nil {
		return err
	}
	srv := &http.Server{Handler: h, ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 2 * time.Minute, ErrorLog: log.New(quiet{}, "", 0)}
	addr := env("DOCKY_PORT", "5006")
	if !strings.Contains(addr, ":") { // 127.0.0.1:5006 works as well
		addr = ":" + addr
	}
	l, err := net.Listen("tcp", addr)
	if err != nil {
		return fmt.Errorf("port %s cannot be used, choose another with DOCKY_PORT: %w", addr[strings.LastIndexByte(addr, ':')+1:], err)
	}
	log.Printf("Docky %s listens on %s", version, addr)
	c.Port = addr[strings.LastIndexByte(addr, ':')+1:]
	go srv.Serve(l)
	c.Start()
	<-ctx.Done()
	end, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	srv.Shutdown(end)
	return nil
}

func open(ctx context.Context, data string) (*core.Core, *store.Store, error) {
	st, err := store.Open(data)
	if err != nil {
		return nil, nil, err
	}
	c, err := core.New(ctx, st, strings.TrimSuffix(env("DOCKY_DIR", "/docker"), "/"), version)
	return c, st, err
}

// runAgent looks after this machine for a Docky on another one. It opens no port.
func runAgent(data string) error {
	id, key, ok := strings.Cut(strings.TrimSpace(env("DOCKY_KEY", "")), ".")
	mains := strings.FieldsFunc(env("DOCKY_MAIN", ""), func(r rune) bool { return r == ',' || r == ' ' })
	if !ok || len(mains) == 0 {
		return errors.New("an agent needs DOCKY_MAIN, the address of your main Docky, and DOCKY_KEY. Docky shows both under Hosts, Add host")
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	c, st, err := open(ctx, data)
	if err != nil {
		return err
	}
	log.Printf("Docky agent %s", version)
	c.Start()
	agent.Run(ctx, mains, id, key, web.NewAgent(c, st))
	return nil
}

// quiet drops the complaints about browsers that hang up.
type quiet struct{}

func (quiet) Write(b []byte) (int, error) { return len(b), nil }
