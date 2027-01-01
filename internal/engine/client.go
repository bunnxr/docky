// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.

// Package engine talks to a Docker Engine. It is a small client for the calls Docky
// needs, so the program stays small and nothing it does not use runs.
package engine

import (
	"bufio"
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	minAPI = "1.40"
	maxAPI = "1.51" // newer engines still speak it; 1.52 changed the disk usage answer
)

// Error is an answer from Docker that is not a success.
type Error struct {
	Status  int
	Message string
}

func (e *Error) Error() string { return e.Message }

// Status is the HTTP status of a Docker error, or 0.
func Status(err error) int {
	var e *Error
	if errors.As(err, &e) {
		return e.Status
	}
	return 0
}

type TLS struct{ CA, Cert, Key []byte }

type Client struct {
	dial func(ctx context.Context) (net.Conn, error)
	http *http.Client
	host string // for the Host header

	mu  sync.Mutex
	api string
}

// New makes a client for unix:///path or tcp://host:port. Nothing is sent yet.
func New(address string, t *TLS) (*Client, error) {
	u, err := url.Parse(address)
	if err != nil {
		return nil, err
	}
	d := &net.Dialer{Timeout: 5 * time.Second, KeepAlive: 30 * time.Second}
	c := &Client{host: "docker"}
	switch u.Scheme {
	case "unix":
		c.dial = func(ctx context.Context) (net.Conn, error) { return d.DialContext(ctx, "unix", u.Path) }
	case "tcp":
		if u.Port() == "" {
			return nil, errors.New("the address needs a port, such as 10.0.0.20:2376")
		}
		c.host = u.Host
		c.dial = func(ctx context.Context) (net.Conn, error) { return d.DialContext(ctx, "tcp", u.Host) }
		if t != nil {
			cfg := &tls.Config{ServerName: u.Hostname(), MinVersion: tls.VersionTLS12}
			if len(t.CA) > 0 {
				cfg.RootCAs = x509.NewCertPool()
				if !cfg.RootCAs.AppendCertsFromPEM(t.CA) {
					return nil, errors.New("the CA certificate cannot be read")
				}
			}
			if len(t.Cert) > 0 || len(t.Key) > 0 {
				pair, err := tls.X509KeyPair(t.Cert, t.Key)
				if err != nil {
					return nil, fmt.Errorf("the client certificate and key do not work: %w", err)
				}
				cfg.Certificates = []tls.Certificate{pair}
			}
			raw := c.dial
			c.dial = func(ctx context.Context) (net.Conn, error) {
				n, err := raw(ctx)
				if err != nil {
					return nil, err
				}
				s := tls.Client(n, cfg)
				hs, stop := context.WithTimeout(ctx, 5*time.Second)
				defer stop()
				if err := s.HandshakeContext(hs); err != nil {
					n.Close()
					return nil, err
				}
				return s, nil
			}
		}
	default:
		return nil, errors.New("the address must start with unix:// or tcp://")
	}
	c.http = &http.Client{Transport: &http.Transport{
		DialContext:         func(ctx context.Context, _, _ string) (net.Conn, error) { return c.dial(ctx) },
		MaxIdleConnsPerHost: 4, IdleConnTimeout: 30 * time.Second, DisableCompression: true,
	}}
	return c, nil
}

func (c *Client) Close() { c.http.CloseIdleConnections() }

func less(a, b string) bool {
	n := func(s string) int {
		x, y, _ := strings.Cut(s, ".")
		i, _ := strconv.Atoi(x)
		j, _ := strconv.Atoi(y)
		return i*1000 + j
	}
	return n(a) < n(b)
}

type Version struct {
	Version       string
	ApiVersion    string
	MinAPIVersion string
}

// Connect asks for the version and settles on an API version both sides know.
func (c *Client) Connect(ctx context.Context) (Version, error) {
	var v Version
	res, err := c.send(ctx, "GET", "/version", nil, nil)
	if err != nil {
		return v, err
	}
	defer res.Body.Close()
	if err := json.NewDecoder(res.Body).Decode(&v); err != nil || v.ApiVersion == "" {
		return v, errors.New("this does not answer like Docker")
	}
	if less(v.ApiVersion, minAPI) {
		return v, fmt.Errorf("Docker %s is too old, Docky needs 19.03 or newer", v.Version)
	}
	api := maxAPI
	if less(v.ApiVersion, api) {
		api = v.ApiVersion
	}
	if v.MinAPIVersion != "" && less(api, v.MinAPIVersion) {
		api = v.MinAPIVersion
	}
	c.mu.Lock()
	c.api = api
	c.mu.Unlock()
	return v, nil
}

func (c *Client) path(p string) string {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.api == "" {
		return p
	}
	return "/v" + c.api + p
}

func (c *Client) send(ctx context.Context, method, path string, q url.Values, body any) (*http.Response, error) {
	var rd io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return nil, err
		}
		rd = bytes.NewReader(b)
	}
	if len(q) > 0 {
		path += "?" + q.Encode()
	}
	req, err := http.NewRequestWithContext(ctx, method, "http://"+c.host+path, rd)
	if err != nil {
		return nil, err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := c.http.Do(req)
	if err != nil {
		var u *url.Error
		if errors.As(err, &u) {
			err = u.Err
		}
		return nil, err
	}
	if res.StatusCode >= 400 {
		defer res.Body.Close()
		return nil, readError(res)
	}
	return res, nil
}

func readError(res *http.Response) error {
	b, _ := io.ReadAll(io.LimitReader(res.Body, 64<<10))
	var m struct{ Message string }
	if json.Unmarshal(b, &m) != nil || m.Message == "" {
		m.Message = strings.TrimSpace(string(b))
	}
	if m.Message == "" {
		m.Message = res.Status
	}
	return &Error{res.StatusCode, m.Message}
}

func (c *Client) do(ctx context.Context, method, path string, q url.Values, body, out any) error {
	res, err := c.send(ctx, method, c.path(path), q, body)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if out == nil {
		_, err = io.Copy(io.Discard, res.Body)
		return err
	}
	return json.NewDecoder(res.Body).Decode(out)
}

// Stream is a two-way connection to an exec.
type Stream struct {
	net.Conn
	r *bufio.Reader
}

func (s *Stream) Read(b []byte) (int, error) { return s.r.Read(b) }

func (c *Client) hijack(ctx context.Context, path string, body any) (*Stream, error) {
	b, err := json.Marshal(body)
	if err != nil {
		return nil, err
	}
	conn, err := c.dial(ctx)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequest("POST", "http://"+c.host+c.path(path), bytes.NewReader(b))
	if err != nil {
		conn.Close()
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Connection", "Upgrade")
	req.Header.Set("Upgrade", "tcp")
	conn.SetDeadline(time.Now().Add(10 * time.Second))
	if err := req.Write(conn); err != nil {
		conn.Close()
		return nil, err
	}
	r := bufio.NewReader(conn)
	res, err := http.ReadResponse(r, req)
	if err != nil {
		conn.Close()
		return nil, err
	}
	if res.StatusCode != http.StatusSwitchingProtocols && res.StatusCode != http.StatusOK {
		err := readError(res)
		conn.Close()
		return nil, err
	}
	conn.SetDeadline(time.Time{})
	return &Stream{conn, r}, nil
}
