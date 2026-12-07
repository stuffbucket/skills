package main

import (
	"bytes"
	"strings"
	"testing"

	"github.com/stuffbucket/skills/server/internal/policy"
)

func runCLI(args ...string) (int, string, string) {
	var out, errb bytes.Buffer
	code := run(args, strings.NewReader(""), &out, &errb)
	return code, out.String(), errb.String()
}

func TestSessionStartCommand(t *testing.T) {
	claude, _ := policy.SessionStart("claude")
	copilot, _ := policy.SessionStart("copilot")
	for _, c := range []struct {
		args []string
		want string
	}{
		{[]string{"session-start"}, claude},
		{[]string{"session-start", "--host", "claude"}, claude},
		{[]string{"session-start", "--host", "copilot"}, copilot},
		{[]string{"session-start", "--host=copilot"}, copilot},
	} {
		code, out, stderr := runCLI(c.args...)
		if code != 0 || out != c.want+"\n" || stderr != "" {
			t.Errorf("%v: code %d out %q stderr %q", c.args, code, out, stderr)
		}
	}
	for _, args := range [][]string{
		{"session-start", "--host", "bogus"},
		{"session-start", "--host"},
		{"session-start", "extra"},
	} {
		code, out, stderr := runCLI(args...)
		if code == 0 || out != "" || stderr == "" {
			t.Errorf("%v: code %d out %q stderr %q", args, code, out, stderr)
		}
	}
}

func TestStartupRequiresRoot(t *testing.T) {
	code, out, stderr := runCLI()
	if code != 1 || out != "" || stderr != "stuffbucket: A catalog root directory argument is required (repository or plugin root)\n" {
		t.Errorf("code %d out %q stderr %q", code, out, stderr)
	}
}
