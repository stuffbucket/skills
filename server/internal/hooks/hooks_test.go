package hooks

import (
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/stuffbucket/skills/server/internal/jsjson"
	"github.com/stuffbucket/skills/server/internal/policy"
)

var ids = []string{"noodle", "poteto"}

func TestParseSwitch(t *testing.T) {
	cases := []struct {
		prompt string
		want   Switch
	}{
		{"/stuffbucket:mode poteto", Switch{TurnOn, "poteto"}},
		{"  /mode Noodle ", Switch{TurnOn, "noodle"}},
		{"/stuffbucket:mode off", Switch{TurnOff, ""}},
		{"/stuffbucket:mode", Switch{Status, ""}},
		{"/stuffbucket:mode turbo", Switch{UnknownMode, "turbo"}},
		{"Use poteto mode.", Switch{TurnOn, "poteto"}},
		{"fix the bug, use the noodle mode please", Switch{TurnOn, "noodle"}},
		{"poteto mode on", Switch{TurnOn, "poteto"}},
		{"switch to Poteto mode and refactor", Switch{TurnOn, "poteto"}},
		{"poteto mode off", Switch{TurnOff, ""}},
		{"ok, mode off now", Switch{TurnOff, ""}},
		{"stop noodle mode", Switch{TurnOff, ""}},
		{"what does poteto mode do?", Switch{}},
		{"use turbo mode", Switch{}},
		{"the mode on this screen is dark", Switch{}},
		{"see /stuffbucket:mode poteto in the docs", Switch{}},
		// Copilot CLI's interactive expansion of the command: the argument survives only in the body line.
		{"The user explicitly invoked the \"/stuffbucket:mode\" skill.\n\n<skill-context name=\"mode\">\nstuffbucket-mode: poteto\n\nThe hook reads the line above.\n</skill-context>", Switch{TurnOn, "poteto"}},
		{"<skill-context>\nstuffbucket-mode: off\n</skill-context>", Switch{TurnOff, ""}},
		{"<skill-context>\nstuffbucket-mode: \n</skill-context>", Switch{Status, ""}},
		{"the stuffbucket-mode: line is documented here", Switch{}},
	}
	for _, c := range cases {
		if got := ParseSwitch(c.prompt, ids); got != c.want {
			t.Errorf("ParseSwitch(%q) = %+v, want %+v", c.prompt, got, c.want)
		}
	}
}

func repoRoot(t *testing.T) string {
	_, file, _, _ := runtime.Caller(0)
	return filepath.Join(filepath.Dir(file), "..", "..", "..")
}

type hostSession struct {
	t    *testing.T
	host string
	id   string
	root string
}

func newSession(t *testing.T, host, id string) *hostSession {
	t.Setenv(StateDirEnv, t.TempDir())
	return &hostSession{t: t, host: host, id: id, root: repoRoot(t)}
}

func (s *hostSession) run(event string, fields ...jsjson.Member) jsjson.Value {
	s.t.Helper()
	key := "session_id"
	if s.host == "copilot" {
		key = "sessionId"
	}
	payload := stringify(jsjson.Obj(append([]jsjson.Member{jsjson.M(key, jsjson.Str(s.id))}, fields...)...))
	res := Handle(Request{Event: event, Host: s.host, Root: s.root, Input: []byte(payload)})
	if res.Err != nil {
		s.t.Fatalf("%s: %v", event, res.Err)
	}
	v, err := jsjson.Parse([]byte(res.JSON))
	if err != nil {
		s.t.Fatalf("%s printed invalid JSON %q", event, res.JSON)
	}
	return v
}

func (s *hostSession) prompt(text string) string {
	s.t.Helper()
	if s.host == "copilot" {
		out := s.run("prompt", jsjson.M("prompt", jsjson.Str(text)), jsjson.M("transformedPrompt", jsjson.Str("<ctx/>\n\n"+text)))
		return out.Get("modifiedTransformedPrompt").S
	}
	return s.run("prompt", jsjson.M("prompt", jsjson.Str(text))).Get("hookSpecificOutput").Get("additionalContext").S
}

func (s *hostSession) tool(name string, args jsjson.Value) (denied bool, reason string) {
	s.t.Helper()
	if s.host == "copilot" {
		out := s.run("pre-tool", jsjson.M("toolName", jsjson.Str(name)), jsjson.M("toolArgs", args))
		return out.Get("permissionDecision").S == "deny", out.Get("permissionDecisionReason").S
	}
	out := s.run("pre-tool", jsjson.M("tool_name", jsjson.Str(name)), jsjson.M("tool_input", args)).Get("hookSpecificOutput")
	return out.Get("permissionDecision").S == "deny", out.Get("permissionDecisionReason").S
}

func skillArgs(name string) jsjson.Value { return jsjson.Obj(jsjson.M("name", jsjson.Str(name))) }

func TestClaudeModeLifecycle(t *testing.T) {
	s := newSession(t, "claude", "claude-session-1")

	if ctx := s.prompt("what is 2+2?"); ctx != "" {
		t.Fatalf("no mode on: want no context, got %q", ctx)
	}
	if denied, _ := s.tool("Write", jsjson.Obj()); denied {
		t.Fatal("no mode on: the gate must not refuse work")
	}

	ctx := s.prompt("Use poteto mode. Add a flag to the CLI.")
	for _, want := range []string{"Poteto mode is now on", "<poteto-mode>", "# Poteto mode", "## Playbook router", "poteto-feature"} {
		if !strings.Contains(ctx, want) {
			t.Errorf("activation context lacks %q", want)
		}
	}

	denied, reason := s.tool("Edit", jsjson.Obj())
	if !denied || !strings.Contains(reason, "no Poteto playbook has been loaded") {
		t.Fatalf("first edit without a playbook: denied=%v reason=%q", denied, reason)
	}
	if denied, _ := s.tool("Edit", jsjson.Obj()); denied {
		t.Fatal("the gate refuses only once per request")
	}

	if ctx := s.prompt("now add a test"); !strings.Contains(ctx, "Poteto mode is on for this session") || strings.Contains(ctx, "# Poteto mode") {
		t.Fatalf("follow-up prompt: want the short reminder, got %q", ctx)
	}
	if denied, _ := s.tool("mcp__plugin_stuffbucket_skills__get_skill", skillArgs("noodle-execute")); denied {
		t.Fatal("get_skill is never refused")
	}
	if denied, _ := s.tool("Bash", jsjson.Obj()); !denied {
		t.Fatal("a playbook from another mode does not satisfy the gate")
	}

	s.prompt("and a changelog entry")
	if denied, _ := s.tool("mcp__plugin_stuffbucket_skills__get_skill", skillArgs("general/poteto-feature")); denied {
		t.Fatal("loading a playbook is never refused")
	}
	if denied, _ := s.tool("Write", jsjson.Obj()); denied {
		t.Fatal("after loading a playbook this request, work is allowed")
	}
	if denied, _ := s.tool("Read", jsjson.Obj()); denied {
		t.Fatal("reading is never gated")
	}

	sub := s.run("subagent-start").Get("hookSpecificOutput").Get("additionalContext").S
	if !strings.Contains(sub, "## Delegate contract") || strings.Contains(sub, "## Delegation roles") {
		t.Fatalf("subagent context must be exactly the delegate contract section, got %q", sub)
	}

	start := s.run("session-start").Get("hookSpecificOutput").Get("additionalContext").S
	if !strings.HasPrefix(start, policy.AdditionalContext()) || !strings.Contains(start, "Poteto mode is on for this session") {
		t.Fatal("after compaction the session-start context restores the policy and the mode")
	}

	if ctx := s.prompt("poteto mode off"); !strings.Contains(ctx, "now off") {
		t.Fatalf("turning off: got %q", ctx)
	}
	s.prompt("edit the readme")
	if denied, _ := s.tool("Write", jsjson.Obj()); denied {
		t.Fatal("mode off: the gate must not refuse work")
	}
	if sub := s.run("subagent-start"); sub.Kind != jsjson.Object || len(sub.O) != 0 {
		t.Fatal("mode off: delegates get no context")
	}
}

func TestCopilotModeLifecycle(t *testing.T) {
	s := newSession(t, "copilot", "4b0e6c1a-copilot")

	got := s.prompt("/stuffbucket:mode noodle")
	if !strings.HasPrefix(got, "<ctx/>\n\n/stuffbucket:mode noodle\n\n") || !strings.Contains(got, "Noodle mode is now on") {
		t.Fatalf("copilot appends the context to the transformed prompt, got %q", got)
	}
	denied, _ := s.tool("apply_patch", jsjson.Str("*** Begin Patch\n*** Add File: a.txt\n+hi\n*** End Patch"))
	if !denied {
		t.Fatal("copilot apply_patch without a playbook is refused")
	}
	s.prompt("run the tests")
	if denied, _ := s.tool("stuffbucket-get_skill", jsjson.Str(`{"name":"noodle-testing"}`)); denied {
		t.Fatal("get_skill is never refused")
	}
	if denied, _ := s.tool("bash", jsjson.Obj(jsjson.M("command", jsjson.Str("go test ./...")))); denied {
		t.Fatal("a playbook loaded through string toolArgs satisfies the gate")
	}
	sub := s.run("subagent-start").Get("additionalContext").S
	if !strings.Contains(sub, "## Stage contract") {
		t.Fatalf("copilot subagent context: %q", sub)
	}
	if got := s.prompt("/stuffbucket:mode turbo"); !strings.Contains(got, "is not a Stuffbucket mode") {
		t.Fatalf("unknown mode: %q", got)
	}
	if got := s.prompt("/stuffbucket:mode"); !strings.Contains(got, "Noodle mode is on") {
		t.Fatalf("status keeps the mode after an unknown name: %q", got)
	}
}

func TestSessionsAreIsolated(t *testing.T) {
	a := newSession(t, "claude", "session-a")
	a.prompt("use poteto mode")
	b := &hostSession{t: t, host: "claude", id: "session-b", root: a.root}
	b.prompt("edit something")
	if denied, _ := b.tool("Write", jsjson.Obj()); denied {
		t.Fatal("a mode in one session does not leak into another")
	}
	c := &hostSession{t: t, host: "copilot", id: "session-a", root: a.root}
	c.prompt("edit something")
	if denied, _ := c.tool("bash", jsjson.Obj()); denied {
		t.Fatal("the same session id on another host is a different session")
	}
}

func TestFailsOpen(t *testing.T) {
	t.Setenv(StateDirEnv, t.TempDir())
	root := repoRoot(t)
	for _, event := range []string{"prompt", "pre-tool", "subagent-start"} {
		for _, input := range []string{"", "not json", `{"tool_name":"Write"}`} {
			for _, r := range []string{root, "", filepath.Join(root, "missing")} {
				res := Handle(Request{Event: event, Host: "claude", Root: r, Input: []byte(input)})
				if res.JSON != "{}" {
					t.Errorf("%s with input %q root %q printed %q, want {}", event, input, r, res.JSON)
				}
			}
		}
	}
	plain, _ := policy.SessionStart("claude")
	if res := Handle(Request{Event: "session-start", Host: "claude"}); res.JSON != plain {
		t.Fatalf("session-start without a root must equal the policy output")
	}
	if res := Handle(Request{Event: "session-start", Host: "claude", Root: filepath.Join(root, "missing")}); res.JSON != plain || res.Err == nil {
		t.Fatal("session-start with a bad root still prints the policy and reports the error")
	}
}

func TestModeSurvivesClear(t *testing.T) {
	t.Setenv(StateDirEnv, t.TempDir())
	root := repoRoot(t)
	call := func(event string, pid int, payload string) Response {
		res := Handle(Request{Event: event, Host: "claude", Root: root, Input: []byte(payload), HostPID: pid})
		if res.Err != nil {
			t.Fatalf("%s: %v", event, res.Err)
		}
		return res
	}
	mode := func(session string) string {
		s, err := OpenStore("claude", session)
		if err != nil {
			t.Fatal(err)
		}
		return s.Mode()
	}

	call("prompt", 4242, `{"session_id":"before-clear","prompt":"/stuffbucket:mode poteto"}`)
	call("session-end", 4242, `{"session_id":"before-clear","reason":"clear"}`)
	start := call("session-start", 4242, `{"session_id":"after-clear","source":"clear"}`)
	if mode("after-clear") != "poteto" || !strings.Contains(start.JSON, "Poteto mode is on for this session") {
		t.Fatalf("/clear in the same host process keeps the mode; got %q", mode("after-clear"))
	}

	call("session-start", 4242, `{"session_id":"cleared-again","source":"clear"}`)
	if mode("cleared-again") != "" {
		t.Fatal("a handoff is taken once")
	}
	call("session-end", 4242, `{"session_id":"after-clear","reason":"clear"}`)
	call("session-start", 9999, `{"session_id":"other-process","source":"clear"}`)
	if mode("other-process") != "" {
		t.Fatal("another host process never takes the handoff")
	}
	call("session-end", 5151, `{"session_id":"after-clear","reason":"logout"}`)
	call("session-start", 5151, `{"session_id":"next-start","source":"startup"}`)
	if mode("next-start") != "" {
		t.Fatal("only /clear hands the mode on")
	}
}

func TestCopilotModeSurvivesClear(t *testing.T) {
	t.Setenv(StateDirEnv, t.TempDir())
	root := repoRoot(t)
	call := func(event string, payload string) {
		if res := Handle(Request{Event: event, Host: "copilot", Root: root, Input: []byte(payload), HostPID: 777}); res.Err != nil {
			t.Fatalf("%s: %v", event, res.Err)
		}
	}
	call("prompt", `{"sessionId":"c-1","prompt":"use noodle mode"}`)
	// Copilot CLI reports /clear as user_exit, then starts the next session as "new" on the next prompt.
	call("session-end", `{"sessionId":"c-1","reason":"user_exit"}`)
	call("session-start", `{"sessionId":"c-2","source":"new"}`)
	s, _ := OpenStore("copilot", "c-2")
	if s.Mode() != "noodle" {
		t.Fatalf("copilot /clear keeps the mode in the same process; got %q", s.Mode())
	}
}
