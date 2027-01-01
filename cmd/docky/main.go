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

	"github.com/bunnxr/docky/internal/core"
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
	files, err := fs.Sub(dist.Dist, "dist")
	if err != nil {
		return err
	}
	h, err := web.New(c, st, files)
	if err != nil {
		return err
	}
	srv := &http.Server{Handler: h, ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 2 * time.Minute, ErrorLog: log.New(quiet{}, "", 0)}
	any := false
	for _, a := range strings.Split(env("DOCKY_ADDR", ":80"), ",") {
		if a = strings.TrimSpace(a); a == "" {
			continue
		}
		l, err := net.Listen("tcp", a)
		if err != nil {
			log.Printf("%s is not free: %v", a, err)
			continue
		}
		any = true
		log.Printf("Docky %s listens on %s", version, a)
		go srv.Serve(l)
	}
	if !any {
		return errors.New("no address to listen on, see DOCKY_ADDR")
	}
	c.Start()
	<-ctx.Done()
	end, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	srv.Shutdown(end)
	return nil
}

// quiet drops the complaints about browsers that hang up.
type quiet struct{}

func (quiet) Write(b []byte) (int, error) { return len(b), nil }
