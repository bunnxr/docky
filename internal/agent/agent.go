// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.

// Package agent connects a Docky on another machine to the main one. The agent calls, so it needs no open port.
// Inside that one connection the main Docky sends its requests the other way round.
package agent

import (
	"context"
	"crypto/ed25519"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"errors"
	"io"
	"log"
	"math/big"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/coder/websocket"
	"github.com/hashicorp/yamux"
)

// NewKey makes the secret that the two share.
func NewKey() string {
	b := make([]byte, 32)
	rand.Read(b)
	return base64.RawURLEncoding.EncodeToString(b)
}

// secure makes the TLS settings of one side. Both sides work out both certificates from the key, so each knows
// exactly whom to expect, and the key itself is never sent. It also encrypts where the address is plain http.
func secure(key string, main bool) (*tls.Config, error) {
	pair := func(who string) (ed25519.PrivateKey, error) {
		seed, err := hkdf.Key(sha256.New, []byte(key), nil, "docky "+who, ed25519.SeedSize)
		if err != nil {
			return nil, err
		}
		return ed25519.NewKeyFromSeed(seed), nil
	}
	mine, theirs := "agent", "main"
	if main {
		mine, theirs = theirs, mine
	}
	priv, err := pair(mine)
	if err != nil {
		return nil, err
	}
	peer, err := pair(theirs)
	if err != nil {
		return nil, err
	}
	now := time.Now()
	cert, err := x509.CreateCertificate(rand.Reader, &x509.Certificate{SerialNumber: big.NewInt(1), NotBefore: now.AddDate(-1, 0, 0), NotAfter: now.AddDate(50, 0, 0)},
		&x509.Certificate{SerialNumber: big.NewInt(1)}, priv.Public(), priv)
	if err != nil {
		return nil, err
	}
	return &tls.Config{
		MinVersion: tls.VersionTLS13, Certificates: []tls.Certificate{{Certificate: [][]byte{cert}, PrivateKey: priv}},
		ClientAuth: tls.RequireAnyClientCert, SessionTicketsDisabled: true,
		InsecureSkipVerify: true, // no name or authority to check; the key below is the check
		VerifyConnection: func(s tls.ConnectionState) error {
			if k, ok := s.PeerCertificates[0].PublicKey.(ed25519.PublicKey); !ok || !k.Equal(peer.Public()) {
				return ErrKey
			}
			return nil
		},
	}, nil
}

var ErrKey = errors.New("the key is not right")

func settings() *yamux.Config {
	c := yamux.DefaultConfig()
	c.KeepAliveInterval = 15 * time.Second
	c.ConnectionWriteTimeout = 30 * time.Second // a slow line may need a while
	c.MaxStreamWindowSize = 1 << 20
	c.LogOutput = io.Discard
	return c
}

// Accept is the main Docky's side of a new connection.
func Accept(ctx context.Context, conn net.Conn, key string) (*yamux.Session, error) {
	conf, err := secure(key, true)
	if err != nil {
		return nil, err
	}
	t := tls.Server(conn, conf)
	ctx, stop := context.WithTimeout(ctx, 10*time.Second)
	defer stop()
	if err := t.HandshakeContext(ctx); err != nil {
		return nil, err
	}
	return yamux.Client(t, settings())
}

// Run keeps the agent connected until ctx ends. The addresses are tried in their order.
func Run(ctx context.Context, mains []string, id, key string, h http.Handler) {
	said := ""
	for pause := time.Second; ctx.Err() == nil; pause = min(pause*2, 30*time.Second) {
		why := make([]string, 0, len(mains))
		for _, m := range mains {
			s, err := dial(ctx, m, id, key)
			if err != nil {
				why = append(why, m+": "+err.Error())
				continue
			}
			log.Printf("Connected to %s", m)
			said = ""
			start := time.Now()
			srv := &http.Server{Handler: h, ReadHeaderTimeout: 30 * time.Second, ErrorLog: log.New(io.Discard, "", 0)}
			end := context.AfterFunc(ctx, func() { s.Close() })
			srv.Serve(s)
			end()
			srv.Close()
			s.Close()
			if time.Since(start) > 10*time.Second {
				pause = time.Second / 2
			}
			why = []string{"The connection to " + m + " ended"}
			break
		}
		if ctx.Err() != nil {
			return
		}
		if t := strings.Join(why, "\n"); t != said {
			log.Printf("%s\nTrying again until it works", t)
			said = t
		}
		select {
		case <-ctx.Done():
		case <-time.After(pause):
		}
	}
}

func dial(ctx context.Context, main, id, key string) (*yamux.Session, error) {
	if !strings.Contains(main, "://") {
		main = "http://" + main
	}
	quick, stop := context.WithTimeout(ctx, 6*time.Second)
	defer stop()
	ws, r, err := websocket.Dial(quick, strings.TrimRight(main, "/")+"/api/agent?id="+url.QueryEscape(id), &websocket.DialOptions{CompressionMode: websocket.CompressionDisabled})
	if err != nil {
		switch {
		case r != nil && r.StatusCode == http.StatusGone:
			return nil, errors.New("this Docky does not have this agent any more")
		case r != nil && r.StatusCode != 0:
			return nil, errors.New("there is no Docky that takes agents at this address")
		case errors.Is(err, context.DeadlineExceeded):
			return nil, errors.New("no answer")
		}
		var op *net.OpError
		if errors.As(err, &op) {
			err = op.Err
		}
		return nil, err
	}
	conf, err := secure(key, false)
	if err != nil {
		ws.CloseNow()
		return nil, err
	}
	t := tls.Client(websocket.NetConn(ctx, ws, websocket.MessageBinary), conf)
	if err := t.HandshakeContext(quick); err != nil {
		ws.CloseNow()
		if errors.Is(err, ErrKey) {
			err = ErrKey
		}
		return nil, err
	}
	return yamux.Server(t, settings())
}
