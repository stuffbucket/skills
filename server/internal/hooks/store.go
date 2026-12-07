package hooks

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

// StateDirEnv overrides where session state is kept (used by tests).
const StateDirEnv = "STUFFBUCKET_STATE_DIR"

// stateTTL bounds how long an idle session's state is kept.
const stateTTL = 30 * 24 * time.Hour

// Store is one session's mode state: a directory holding one small file per
// field, each replaced atomically, so hooks that run concurrently (parallel
// tool calls) never overwrite one another's fields.
//
//	mode    the active mode id; absent when no mode is on
//	turn    an id for the current prompt, replaced by every prompt hook
//	loaded  the turn in which a playbook of the active mode was loaded
//	gated   the turn in which the playbook gate already refused an action
type Store struct {
	dir string
}

func stateBase() (string, error) {
	if dir := os.Getenv(StateDirEnv); dir != "" {
		return dir, nil
	}
	cache, err := os.UserCacheDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(cache, "stuffbucket", "sessions"), nil
}

var unsafeKey = regexp.MustCompile(`[^A-Za-z0-9._-]`)

// OpenStore opens (creating if needed) the state for a host session.
func OpenStore(host, session string) (*Store, error) {
	if session == "" {
		return nil, errors.New("no session id")
	}
	base, err := stateBase()
	if err != nil {
		return nil, err
	}
	key := host + "-" + unsafeKey.ReplaceAllString(session, "_")
	if len(key) > 128 {
		key = key[:128]
	}
	dir := filepath.Join(base, key)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	return &Store{dir: dir}, nil
}

func (s *Store) read(name string) string {
	data, err := os.ReadFile(filepath.Join(s.dir, name))
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(data))
}

func (s *Store) write(name, value string) error {
	tmp, err := os.CreateTemp(s.dir, "."+name+"-*")
	if err != nil {
		return err
	}
	if _, err := tmp.WriteString(value); err != nil {
		tmp.Close()
		os.Remove(tmp.Name())
		return err
	}
	if err := tmp.Close(); err != nil {
		os.Remove(tmp.Name())
		return err
	}
	if err := os.Rename(tmp.Name(), filepath.Join(s.dir, name)); err != nil {
		os.Remove(tmp.Name())
		return err
	}
	now := time.Now()
	return os.Chtimes(s.dir, now, now)
}

func (s *Store) Mode() string              { return s.read("mode") }
func (s *Store) SetMode(id string) error   { return s.write("mode", id) }
func (s *Store) Turn() string              { return s.read("turn") }
func (s *Store) LoadedTurn() string        { return s.read("loaded") }
func (s *Store) GatedTurn() string         { return s.read("gated") }
func (s *Store) MarkLoaded(t string) error { return s.write("loaded", t) }
func (s *Store) MarkGated(t string) error  { return s.write("gated", t) }

func (s *Store) ClearMode() error {
	err := os.Remove(filepath.Join(s.dir, "mode"))
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}

// NewTurn starts a turn and returns its id.
func (s *Store) NewTurn() (string, error) {
	var b [8]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	id := hex.EncodeToString(b[:])
	return id, s.write("turn", id)
}

// PruneStale removes session state untouched for longer than stateTTL.
func PruneStale() {
	base, err := stateBase()
	if err != nil {
		return
	}
	entries, err := os.ReadDir(base)
	if err != nil {
		return
	}
	cutoff := time.Now().Add(-stateTTL)
	for _, e := range entries {
		info, err := e.Info()
		if err == nil && info.ModTime().Before(cutoff) {
			os.RemoveAll(filepath.Join(base, e.Name()))
		}
	}
}

func handoffPath(host string, pid int) (string, error) {
	base, err := stateBase()
	if err != nil {
		return "", err
	}
	return filepath.Join(base, fmt.Sprintf("handoff-%s-%d", host, pid)), nil
}

func writeHandoff(host string, pid int, mode string) error {
	path, err := handoffPath(host, pid)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	return os.WriteFile(path, []byte(mode), 0o600)
}

// takeHandoff returns and removes the mode a just-ended session left for this
// host process, if it is younger than ttl.
func takeHandoff(host string, pid int, ttl time.Duration) string {
	path, err := handoffPath(host, pid)
	if err != nil {
		return ""
	}
	info, err := os.Stat(path)
	if err != nil {
		return ""
	}
	data, _ := os.ReadFile(path)
	os.Remove(path)
	if time.Since(info.ModTime()) > ttl {
		return ""
	}
	return strings.TrimSpace(string(data))
}
