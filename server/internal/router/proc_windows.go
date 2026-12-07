//go:build windows

package router

import (
	"errors"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

// lookPath finds an interpreter the way Node's spawn does on Windows: each
// PATH directory in order, trying only name.com then name.exe. exec.LookPath
// would also return .bat/.cmd shims (pyenv-win, nvm, scoop), which Windows
// runs through cmd.exe, where scriptArgs such as "&calc" become commands.
func lookPath(name string) (string, error) {
	for _, dir := range filepath.SplitList(os.Getenv("PATH")) {
		dir = strings.Trim(dir, `"`)
		if dir == "" {
			continue
		}
		for _, ext := range []string{".com", ".exe"} {
			candidate := filepath.Join(dir, name+ext)
			if info, err := os.Stat(candidate); err == nil && info.Mode().IsRegular() {
				return candidate, nil
			}
		}
	}
	return "", &exec.Error{Name: name, Err: errors.Join(exec.ErrNotFound, fs.ErrNotExist)}
}

func isolate(*exec.Cmd) {}

// Windows has no SIGTERM for console children; TerminateProcess is the only
// stop, so both steps kill the interpreter.
func stopTree(p *os.Process) { _ = p.Kill() }

func killTree(p *os.Process) { _ = p.Kill() }
