// Package policy holds the canonical Stuffbucket routing policy. The MCP
// server publishes it as initialize instructions and the session-start hook
// injects it into the host's context.
package policy

import (
	_ "embed"
	"fmt"
	"strings"

	"github.com/stuffbucket/skills/server/internal/jsjson"
)

//go:embed routing-policy.txt
var raw string

// Text is the routing policy. A trailing newline in the source file is not
// part of the policy, so editors that append one do not change the output.
var Text = strings.TrimSuffix(strings.TrimSuffix(raw, "\n"), "\r")

// AdditionalContext is the routing policy as hooks inject it.
func AdditionalContext() string {
	return "<EXTREMELY_IMPORTANT>\n" + Text + "\n</EXTREMELY_IMPORTANT>"
}

// SessionStart returns the hook's single JSON output line (without the
// trailing newline) for the given host: "claude" (the default) emits the
// Claude Code hookSpecificOutput envelope, "copilot" a bare
// additionalContext object.
func SessionStart(host string) (string, error) {
	ctx := jsjson.Str(AdditionalContext())
	var out jsjson.Value
	switch host {
	case "", "claude":
		out = jsjson.Obj(jsjson.M("hookSpecificOutput", jsjson.Obj(
			jsjson.M("hookEventName", jsjson.Str("SessionStart")),
			jsjson.M("additionalContext", ctx),
		)))
	case "copilot":
		out = jsjson.Obj(jsjson.M("additionalContext", ctx))
	default:
		return "", fmt.Errorf("unknown --host %q (expected claude or copilot)", host)
	}
	text, _ := jsjson.Stringify(out, "")
	return text, nil
}
