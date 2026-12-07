package router

import (
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"syscall"
	"time"

	"github.com/stuffbucket/skills/server/internal/jsjson"
	"github.com/stuffbucket/skills/server/internal/jsstr"
)

const maxScriptOutputBytes = 1024 * 1024

// Variables so tests can shorten them.
var (
	scriptTimeout = 30 * time.Second
	killGrace     = 5 * time.Second
)

// errNodeMissing is returned for JavaScript scripts when no `node` is on
// PATH: the native server no longer brings its own Node.js runtime.
var errNodeMissing = errors.New("this script requires Node.js, but `node` was not found on PATH")

type invocation struct {
	command string // the name reported in spawn errors, as Node reports it
	path    string // resolved executable, empty when not found
}

func scriptCommand(resourcePath string) (invocation, error) {
	switch jsstr.Lower(extname(resourcePath)) {
	case ".sh", ".bash":
		return lookup("sh"), nil
	case ".py":
		return lookup("python3"), nil
	case ".js", ".cjs", ".mjs":
		inv := lookup("node")
		if inv.path == "" {
			return invocation{}, errNodeMissing
		}
		// Node reported process.execPath, the absolute interpreter path.
		inv.command = inv.path
		return inv, nil
	}
	return invocation{}, errors.New("Executable skill resources must use .sh, .bash, .js, .cjs, .mjs, or .py")
}

func lookup(name string) invocation {
	p, err := lookPath(name)
	if err != nil {
		return invocation{command: name}
	}
	if abs, err := filepath.Abs(p); err == nil {
		p = abs
	}
	return invocation{command: name, path: p}
}

// outputSink mirrors spawnSync's maxBuffer accounting: stdout and stderr
// share one budget, the chunk that crosses it is kept, and crossing it
// stops the child with SIGTERM.
type outputSink struct {
	mu       *sync.Mutex
	buf      []byte
	total    *int
	overflow func()
	stopped  *bool
}

func (s *outputSink) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if *s.stopped {
		return len(p), nil
	}
	s.buf = append(s.buf, p...)
	*s.total += len(p)
	if *s.total > maxScriptOutputBytes {
		*s.stopped = true
		s.overflow()
	}
	return len(p), nil
}

type spawnResult struct {
	status   *int
	signal   string
	stdout   string
	stderr   string
	errCode  string
	errorMsg string
}

func spawnSync(inv invocation, args []string, cwd string) spawnResult {
	if inv.path == "" {
		return spawnResult{errCode: "ENOENT", errorMsg: "spawnSync " + inv.command + " ENOENT"}
	}
	cmd := exec.Command(inv.path, args...)
	cmd.Args[0] = inv.command
	cmd.Dir = cwd
	cmd.WaitDelay = killGrace
	isolate(cmd)

	var (
		mu       sync.Mutex
		total    int
		stopped  bool
		errCode  string
		procOnce sync.Once
	)
	setError := func(code string) {
		if errCode == "" {
			errCode = code
		}
	}
	// terminate asks the script's whole process tree to stop, then forces it
	// after killGrace, so a script that ignores SIGTERM cannot hold the
	// (sequential) server past the timeout.
	var forceKill *time.Timer
	terminate := func() {
		procOnce.Do(func() {
			if cmd.Process != nil {
				stopTree(cmd.Process)
				forceKill = time.AfterFunc(killGrace, func() { killTree(cmd.Process) })
			}
		})
	}
	stdout := &outputSink{mu: &mu, total: &total, stopped: &stopped}
	stderr := &outputSink{mu: &mu, total: &total, stopped: &stopped}
	overflow := func() {
		setError("ENOBUFS")
		go terminate()
	}
	stdout.overflow, stderr.overflow = overflow, overflow
	cmd.Stdout, cmd.Stderr = stdout, stderr
	cmd.Stdin = nil

	if err := cmd.Start(); err != nil {
		code := "ENOENT"
		var errno syscall.Errno
		if errors.As(err, &errno) {
			if n, ok := errnoNames[errno]; ok {
				code = n[0]
			}
		} else if errors.Is(err, os.ErrPermission) {
			code = "EACCES"
		}
		return spawnResult{errCode: code, errorMsg: "spawnSync " + inv.command + " " + code}
	}
	timer := time.AfterFunc(scriptTimeout, func() {
		mu.Lock()
		setError("ETIMEDOUT")
		mu.Unlock()
		terminate()
	})
	waitErr := cmd.Wait()
	timer.Stop()
	procOnce.Do(func() {})
	if forceKill != nil {
		forceKill.Stop()
	}

	res := spawnResult{}
	mu.Lock()
	res.stdout = jsstr.DecodeUTF8Lossy(stdout.buf)
	res.stderr = jsstr.DecodeUTF8Lossy(stderr.buf)
	code := errCode
	mu.Unlock()

	if state := cmd.ProcessState; state != nil {
		if ws, ok := state.Sys().(syscall.WaitStatus); ok && ws.Signaled() {
			res.signal = signalName(ws.Signal())
		} else {
			c := state.ExitCode()
			res.status = &c
		}
	} else if waitErr != nil && !errors.Is(waitErr, io.EOF) {
		code = "EIO"
	}
	if code != "" {
		res.errCode = code
		res.errorMsg = "spawnSync " + inv.command + " " + code
	}
	return res
}

func executionText(skill *Skill, resourceName string, r spawnResult) string {
	exitCode := jsjson.NullV()
	if r.status != nil {
		exitCode = jsjson.Num(float64(*r.status))
	}
	signal := jsjson.NullV()
	if r.signal != "" {
		signal = jsjson.Str(r.signal)
	}
	members := []jsjson.Member{
		jsjson.M("skill", skill.NameV),
		jsjson.M("script", jsjson.Str(resourceName)),
		jsjson.M("exitCode", exitCode),
		jsjson.M("signal", signal),
		jsjson.M("stdout", jsjson.Str(r.stdout)),
		jsjson.M("stderr", jsjson.Str(r.stderr)),
		jsjson.M("timedOut", jsjson.BoolV(r.errCode == "ETIMEDOUT")),
	}
	if r.errorMsg != "" {
		members = append(members, jsjson.M("error", jsjson.Str(r.errorMsg)))
	}
	text, _ := jsjson.Stringify(jsjson.Obj(members...), "  ")
	return text
}
