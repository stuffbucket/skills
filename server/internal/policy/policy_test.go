package policy

import (
	"bytes"
	"encoding/json"
	"strings"
	"testing"
)

func marshal(t *testing.T, v any) string {
	t.Helper()
	var b bytes.Buffer
	enc := json.NewEncoder(&b)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil {
		t.Fatal(err)
	}
	return strings.TrimSuffix(b.String(), "\n")
}

func TestPolicyText(t *testing.T) {
	if !strings.HasPrefix(Text, "Stuffbucket provides packaged workflows through the `list_skills` and `get_skill` MCP tools.\n\nRouting policy:\n") ||
		!strings.Contains(Text, "`use stuffbucket`") ||
		!strings.HasSuffix(Text, "Follow any loaded skill subject to user and repository instructions.") {
		t.Errorf("unexpected policy text:\n%s", Text)
	}
}

func TestSessionStartClaude(t *testing.T) {
	want := marshal(t, map[string]any{"hookSpecificOutput": map[string]any{
		"additionalContext": "<EXTREMELY_IMPORTANT>\n" + Text + "\n</EXTREMELY_IMPORTANT>",
		"hookEventName":     "SessionStart",
	}})
	// encoding/json sorts map keys; session-start.cjs emits hookEventName first.
	want = strings.Replace(want, `{"additionalContext":`, `{"hookEventName":"SessionStart","additionalContext":`, 1)
	want = strings.Replace(want, `,"hookEventName":"SessionStart"}}`, `}}`, 1)
	for _, host := range []string{"", "claude"} {
		got, err := SessionStart(host)
		if err != nil || got != want {
			t.Errorf("host %q:\n got  %s\n want %s (%v)", host, got, want, err)
		}
	}
}

func TestSessionStartCopilot(t *testing.T) {
	want := marshal(t, map[string]string{"additionalContext": "<EXTREMELY_IMPORTANT>\n" + Text + "\n</EXTREMELY_IMPORTANT>"})
	got, err := SessionStart("copilot")
	if err != nil || got != want {
		t.Errorf("got %s, want %s (%v)", got, want, err)
	}
}

func TestSessionStartUnknownHost(t *testing.T) {
	if _, err := SessionStart("vscode"); err == nil {
		t.Error("expected an error for an unknown host")
	}
}
