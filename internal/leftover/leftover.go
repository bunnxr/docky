// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.

// Package leftover finds and frees what Docker's own clean-up does not see: leases of containers that
// are gone, and container logs. It runs inside a short-lived helper container, started by Docky from its
// own image, because Docky itself has neither containerd's socket nor Docker's folder.
package leftover

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// Where the helper finds things.
const (
	Socket = "/containerd.sock"
	Logs   = "/containers"
	minAge = time.Hour
)

var containerID = regexp.MustCompile(`^[0-9a-f]{64}$`)

// Main runs in the helper. "scan" prints a line for each lease and log, "lease <id>" and "log <id>" free one.
func Main(args []string) error {
	ctx, stop := context.WithTimeout(context.Background(), time.Minute)
	defer stop()
	if len(args) == 1 && args[0] == "scan" {
		return scan(ctx)
	}
	for i := 0; i+1 < len(args); i += 2 {
		kind, id := args[i], args[i+1]
		if !containerID.MatchString(id) {
			return errors.New("not a container ID: " + id)
		}
		var err error
		switch kind {
		case "lease":
			err = free(ctx, id)
		case "log":
			err = empty(id)
		default:
			err = errors.New("unknown: " + kind)
		}
		if err != nil {
			fmt.Printf("error %s %s %s\n", kind, id, strings.ReplaceAll(err.Error(), "\n", " "))
		}
	}
	return nil
}

func scan(ctx context.Context) error {
	dirs, _ := os.ReadDir(Logs)
	for _, d := range dirs {
		if n := logSize(d.Name()); n > 0 {
			fmt.Println("log", d.Name(), n)
		}
	}
	if _, err := os.Stat(Socket); err != nil {
		return nil
	}
	l, err := leases(ctx)
	if err != nil {
		return err
	}
	fmt.Println("leases", len(l)) // says that they could be read
	for _, x := range l {
		if time.Since(x.created) >= minAge {
			n, err := x.size(ctx)
			if err != nil {
				return err
			}
			fmt.Println("lease", x.id, n)
		}
	}
	return nil
}

// ---- logs ----

func logFiles(id string) []string {
	if !containerID.MatchString(id) {
		return nil
	}
	l, _ := filepath.Glob(filepath.Join(Logs, id, id+"-json.log*"))
	return l
}

func logSize(id string) (n int64) {
	for _, f := range logFiles(id) {
		if i, err := os.Lstat(f); err == nil && i.Mode().IsRegular() {
			n += i.Size()
		}
	}
	return n
}

// empty clears the log Docker writes to, which is safe while the container runs, and removes the older parts.
func empty(id string) error {
	var out error
	for _, f := range logFiles(id) {
		if i, err := os.Lstat(f); err != nil || !i.Mode().IsRegular() {
			continue
		}
		if strings.HasSuffix(f, "-json.log") {
			out = errors.Join(out, os.Truncate(f, 0))
		} else {
			out = errors.Join(out, os.Remove(f))
		}
	}
	return out
}

// ---- leases ----

type lease struct {
	id      string
	created time.Time
}

// leases lists those named after a container. Leases of pulls and builds have other names and are never touched.
func leases(ctx context.Context) (out []lease, err error) {
	b, err := call(ctx, "containerd.services.leases.v1.Leases/List", nil)
	if err != nil {
		return nil, err
	}
	err = fields(b, func(n int, v uint64, sub []byte) error {
		if n != 1 {
			return nil
		}
		var x lease
		var secs uint64
		if err := fields(sub, func(n int, _ uint64, s []byte) error {
			if n == 1 {
				x.id = string(s)
			}
			if n == 2 {
				return fields(s, func(n int, v uint64, _ []byte) error {
					if n == 1 {
						secs = v
					}
					return nil
				})
			}
			return nil
		}); err != nil {
			return err
		}
		if containerID.MatchString(x.id) && secs > 0 {
			x.created = time.Unix(int64(secs), 0)
			out = append(out, x)
		}
		return nil
	})
	return out, err
}

// size is what the lease's own snapshots take. The layers below them may add to that.
func (x lease) size(ctx context.Context) (total uint64, err error) {
	b, err := call(ctx, "containerd.services.leases.v1.Leases/ListResources", str(1, x.id))
	if err != nil {
		return 0, err
	}
	err = fields(b, func(n int, _ uint64, sub []byte) error {
		var id, kind string
		if err := fields(sub, func(n int, _ uint64, s []byte) error {
			if n == 1 {
				id = string(s)
			} else if n == 2 {
				kind = string(s)
			}
			return nil
		}); err != nil {
			return err
		}
		snap, ok := strings.CutPrefix(kind, "snapshots/")
		if !ok {
			return nil
		}
		u, err := call(ctx, "containerd.services.snapshots.v1.Snapshots/Usage", append(str(1, snap), str(2, id)...))
		if err != nil {
			return nil // the snapshot is gone already
		}
		return fields(u, func(n int, v uint64, _ []byte) error {
			if n == 1 {
				total += v
			}
			return nil
		})
	})
	return total, err
}

// free deletes one lease, if it is old enough, and waits until containerd has freed the space.
func free(ctx context.Context, id string) error {
	l, err := leases(ctx)
	if err != nil {
		return err
	}
	for _, x := range l {
		if x.id == id {
			if time.Since(x.created) < minAge {
				return errors.New("too new")
			}
			_, err := call(ctx, "containerd.services.leases.v1.Leases/Delete", append(str(1, id), 2<<3, 1))
			return err
		}
	}
	return nil
}

// ---- the few bits of gRPC and protobuf this needs; the official client would double the size of Docky ----

var client = func() *http.Client {
	p := new(http.Protocols)
	p.SetUnencryptedHTTP2(true)
	return &http.Client{Transport: &http.Transport{Protocols: p, DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return new(net.Dialer).DialContext(ctx, "unix", Socket)
	}}}
}()

func call(ctx context.Context, method string, msg []byte) ([]byte, error) {
	body := make([]byte, 5, 5+len(msg))
	binary.BigEndian.PutUint32(body[1:], uint32(len(msg)))
	req, err := http.NewRequestWithContext(ctx, "POST", "http://containerd/"+method, bytes.NewReader(append(body, msg...)))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/grpc")
	req.Header.Set("TE", "trailers")
	req.Header.Set("Containerd-Namespace", "moby")
	res, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	b, err := io.ReadAll(res.Body)
	if err != nil {
		return nil, err
	}
	get := func(k string) string {
		if v := res.Trailer.Get(k); v != "" {
			return v
		}
		return res.Header.Get(k)
	}
	if s := get("Grpc-Status"); s != "0" {
		return nil, errors.New("containerd: " + get("Grpc-Message") + " (" + s + ")")
	}
	if len(b) < 5 || b[0] != 0 || int(binary.BigEndian.Uint32(b[1:])) != len(b)-5 {
		return nil, errors.New("containerd gave an answer that cannot be read")
	}
	return b[5:], nil
}

func str(n int, s string) []byte {
	b := binary.AppendUvarint([]byte{byte(n<<3 | 2)}, uint64(len(s)))
	return append(b, s...)
}

// fields calls f for each field of a protobuf message: v for numbers, sub for texts and messages.
func fields(b []byte, f func(n int, v uint64, sub []byte) error) error {
	bad := errors.New("containerd gave an answer that cannot be read")
	for len(b) > 0 {
		tag, k := binary.Uvarint(b)
		if k <= 0 {
			return bad
		}
		b = b[k:]
		var v uint64
		var sub []byte
		switch tag & 7 {
		case 0:
			if v, k = binary.Uvarint(b); k <= 0 {
				return bad
			}
			b = b[k:]
		case 1, 5:
			k = 8
			if tag&7 == 5 {
				k = 4
			}
			if len(b) < k {
				return bad
			}
			b = b[k:]
			continue
		case 2:
			n, k := binary.Uvarint(b)
			if k <= 0 || n > uint64(len(b)-k) {
				return bad
			}
			sub, b = b[k:k+int(n)], b[k+int(n):]
		default:
			return bad
		}
		if err := f(int(tag>>3), v, sub); err != nil {
			return err
		}
	}
	return nil
}

// Found is what a scan printed, by container ID.
type Found struct {
	Leases map[string]int64 // nil: containerd could not be asked
	Logs   map[string]int64
}

// Read understands what the helper printed.
func Read(out string) Found {
	f := Found{Logs: map[string]int64{}}
	for _, l := range strings.Split(out, "\n") {
		w := strings.Fields(l)
		if len(w) == 2 && w[0] == "leases" && f.Leases == nil {
			f.Leases = map[string]int64{}
		}
		if len(w) != 3 || !containerID.MatchString(w[1]) {
			continue
		}
		n, err := strconv.ParseInt(w[2], 10, 64)
		if err != nil {
			continue
		}
		if w[0] == "log" {
			f.Logs[w[1]] = n
		}
		if w[0] == "lease" && f.Leases != nil {
			f.Leases[w[1]] = n
		}
	}
	return f
}
