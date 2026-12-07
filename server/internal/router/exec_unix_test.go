//go:build unix

package router

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"
)

// A script that ignores SIGTERM, and anything it started, must not outlive the
// timeout by more than the kill grace period: the server handles one request
// at a time, so a stuck script would block every later call.
func TestTimeoutKillsScriptThatIgnoresSIGTERM(t *testing.T) {
	scriptTimeout, killGrace = 200*time.Millisecond, 200*time.Millisecond
	t.Cleanup(func() { scriptTimeout, killGrace = 30*time.Second, 5*time.Second })

	dir := t.TempDir()
	pidFile := filepath.Join(dir, "grandchild.pid")
	script := filepath.Join(dir, "stuck.sh")
	body := "trap '' TERM\nsleep 60 &\necho $! > " + pidFile + "\nwhile :; do :; done\n"
	if err := os.WriteFile(script, []byte(body), 0o755); err != nil {
		t.Fatal(err)
	}

	done := make(chan spawnResult, 1)
	go func() { done <- spawnSync(lookup("sh"), []string{script}, dir) }()
	var res spawnResult
	select {
	case res = <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("spawnSync still running 5s after a 200ms timeout; the script was never killed")
	}
	if res.errCode != "ETIMEDOUT" || res.signal != "SIGKILL" {
		t.Fatalf("got errCode=%q signal=%q; want ETIMEDOUT and SIGKILL", res.errCode, res.signal)
	}
	raw, err := os.ReadFile(pidFile)
	if err != nil {
		t.Fatal(err)
	}
	pid, err := strconv.Atoi(strings.TrimSpace(string(raw)))
	if err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(2 * time.Second)
	for syscall.Kill(pid, 0) == nil {
		if time.Now().After(deadline) {
			t.Fatalf("grandchild %d still running after the script was killed", pid)
		}
		time.Sleep(20 * time.Millisecond)
	}
}
