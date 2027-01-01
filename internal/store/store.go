// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.

// Package store keeps Docky's own data in one JSON file.
package store

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"time"
)

type Session struct {
	Hash    string    `json:"hash"`
	Expires time.Time `json:"expires"`
}

type Host struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Kind    string `json:"kind"` // "socket", "tcp" or "agent"
	Address string `json:"address"`
	TLS     bool   `json:"tls"`
	Key     string `json:"key,omitempty"` // shared with the agent
}

type Settings struct {
	AuthEnabled  bool     `json:"authEnabled"`
	AllowedHosts []string `json:"allowedHosts"`
	HomeView     string   `json:"homeView"`
}

// Kept is the image one service used before its last update.
type Kept struct {
	Service string `json:"service"`
	Image   string `json:"image"`
	OldID   string `json:"oldId"`
}

type Undo struct {
	At    time.Time `json:"at"`
	Items []Kept    `json:"items"`
}

// Checked is what the registry said about one image name.
type Checked struct {
	Digest string `json:"digest"`
	Undone string `json:"undone,omitempty"` // this digest was installed and taken back
}

type Data struct {
	Version   int                `json:"version"`
	Password  string             `json:"password,omitempty"`
	Sessions  []Session          `json:"sessions"`
	Settings  Settings           `json:"settings"`
	Hosts     []Host             `json:"hosts"`
	Undo      map[string]Undo    `json:"undo,omitempty"`
	Images    map[string]Checked `json:"images,omitempty"`
	CheckedAt *time.Time         `json:"checkedAt,omitempty"`
	Failed    int                `json:"checkFailed,omitempty"`
}

type Store struct {
	mu   sync.Mutex
	dir  string
	data Data
}

const resetMarker = "reset-login"

// Open reads the data. A file that cannot be read stops Docky: falling back to
// an empty one would let the next visitor choose a new password.
func Open(dir string) (*Store, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	s := &Store{dir: dir, data: Data{Version: 1, Settings: Settings{AuthEnabled: true, HomeView: "stacks"}}}
	b, err := os.ReadFile(s.file())
	switch {
	case errors.Is(err, os.ErrNotExist):
	case err != nil:
		return nil, err
	default:
		if err := json.Unmarshal(b, &s.data); err != nil {
			return nil, fmt.Errorf("%s is damaged: %w", s.file(), err)
		}
	}
	if _, err := os.Stat(filepath.Join(dir, resetMarker)); err == nil {
		if err := s.Update(func(d *Data) { d.Password, d.Sessions, d.Settings.AuthEnabled = "", nil, true }); err != nil {
			return nil, err
		}
		if err := os.Remove(filepath.Join(dir, resetMarker)); err != nil {
			return nil, err
		}
	}
	return s, nil
}

// RequestReset makes the next start remove the password.
func RequestReset(dir string) error {
	return os.WriteFile(filepath.Join(dir, resetMarker), nil, 0o600)
}

func (s *Store) file() string { return filepath.Join(s.dir, "docky.json") }

// Dir is the folder for Docky's own files.
func (s *Store) Dir() string { return s.dir }

// View reads the data. Keep nothing that is changed in place afterwards.
func (s *Store) View(f func(d *Data)) {
	s.mu.Lock()
	defer s.mu.Unlock()
	f(&s.data)
}

// Update changes the data and writes it.
func (s *Store) Update(f func(d *Data)) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	f(&s.data)
	b, err := json.MarshalIndent(&s.data, "", "  ")
	if err != nil {
		return err
	}
	tmp := s.file() + ".tmp"
	h, err := os.OpenFile(tmp, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	_, err = h.Write(b)
	err = errors.Join(err, h.Sync(), h.Close())
	if err != nil {
		return err
	}
	return os.Rename(tmp, s.file())
}
