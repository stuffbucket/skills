package hooks

import (
	"fmt"
	"io"
	"strings"
	"time"

	"github.com/stuffbucket/skills/server/internal/jsjson"
	"github.com/stuffbucket/skills/server/internal/policy"
)

// Events, named the same for every host. The host's hook configuration maps
// its own event names onto these:
//
//	session-start   Claude SessionStart, Copilot sessionStart
//	prompt          Claude UserPromptSubmit, Copilot userPromptTransformed
//	pre-tool        Claude PreToolUse, Copilot preToolUse
//	subagent-start  Claude SubagentStart, Copilot subagentStart
//	session-end     Claude SessionEnd, Copilot sessionEnd (hand the mode across /clear)
var Events = []string{"session-start", "prompt", "pre-tool", "subagent-start", "session-end"}

// Request is one hook invocation.
type Request struct {
	Event string
	Host  string // "claude" or "copilot"
	Root  string // plugin or repository root; empty disables modes
	Input []byte // the host's JSON payload on stdin; may be empty
	// HostPID is the host process. It links the two sessions of a /clear,
	// which both hosts implement as a new session in the same process.
	HostPID int
}

// Response is what the hook prints: one JSON line. Err, when set, is reported
// on stderr; the hook still exits 0 so a failure never blocks the host.
type Response struct {
	JSON string
	Err  error
}

// ValidHost reports whether host is a supported host name.
func ValidHost(host string) bool { return host == "claude" || host == "copilot" }

// ValidEvent reports whether event is a supported hook event.
func ValidEvent(event string) bool { return contains(Events, event) }

type input struct{ v jsjson.Value }

func parseInput(data []byte) input {
	if len(strings.TrimSpace(string(data))) == 0 {
		return input{}
	}
	v, err := jsjson.Parse(data)
	if err != nil {
		return input{}
	}
	return input{v}
}

// str returns the first string field present among keys (Claude uses
// snake_case, Copilot camelCase).
func (in input) str(keys ...string) string {
	for _, k := range keys {
		if f := in.v.Get(k); f.Kind == jsjson.String {
			return f.S
		}
	}
	return ""
}

func (in input) toolArgs() jsjson.Value {
	for _, k := range []string{"tool_input", "toolArgs"} {
		f := in.v.Get(k)
		if f.Kind == jsjson.String {
			if parsed, err := jsjson.Parse([]byte(f.S)); err == nil {
				return parsed
			}
		}
		if f.Kind == jsjson.Object {
			return f
		}
	}
	return jsjson.Value{}
}

// Handle runs one hook event.
func Handle(req Request) Response {
	in := parseInput(req.Input)
	switch req.Event {
	case "session-start":
		return sessionStart(req, in)
	case "prompt":
		return prompt(req, in)
	case "pre-tool":
		return preTool(req, in)
	case "subagent-start":
		return subagentStart(req, in)
	case "session-end":
		return sessionEnd(req, in)
	}
	return Response{JSON: "{}", Err: fmt.Errorf("unknown hook event %q", req.Event)}
}

// session resolves the catalog and the session's state. Either may be nil
// when modes are unavailable; err explains why.
func session(req Request, in input) (*Catalog, *Store, error) {
	if req.Root == "" {
		return nil, nil, nil
	}
	cat, err := LoadCatalog(req.Root)
	if err != nil {
		return nil, nil, err
	}
	store, err := OpenStore(req.Host, in.str("session_id", "sessionId"))
	if err != nil {
		return cat, nil, err
	}
	return cat, store, nil
}

func activeMode(cat *Catalog, store *Store) *Mode {
	if cat == nil || store == nil {
		return nil
	}
	return cat.Find(store.Mode())
}

// /clear ends one session and starts another in the same host process. The
// ending session leaves its mode for that process; the new one takes it if it
// arrives within handoffTTL. Claude Code names the reason ("clear") and the
// next source ("clear"). Copilot CLI reports /clear like an exit ("user_exit",
// then "new"), but after a real exit no later session runs in that process.
const handoffTTL = 2 * time.Minute

func endsByClear(host string, in input) bool {
	return host == "copilot" || in.str("reason") == "clear"
}

func startsAfterClear(host string, in input) bool {
	if host == "copilot" {
		return in.str("source") == "new"
	}
	return in.str("source") == "clear"
}

func sessionEnd(req Request, in input) Response {
	cat, store, err := session(req, in)
	m := activeMode(cat, store)
	if m == nil || !endsByClear(req.Host, in) || req.HostPID <= 0 {
		return Response{JSON: "{}", Err: err}
	}
	return Response{JSON: "{}", Err: writeHandoff(req.Host, req.HostPID, m.ID)}
}

func sessionStart(req Request, in input) Response {
	PruneStale()
	text := policy.AdditionalContext()
	cat, store, err := session(req, in)
	if store != nil && startsAfterClear(req.Host, in) && req.HostPID > 0 && store.Mode() == "" {
		if id := takeHandoff(req.Host, req.HostPID, handoffTTL); id != "" && cat.Find(id) != nil {
			err = store.SetMode(id)
		}
	}
	if m := activeMode(cat, store); m != nil {
		ctx, merr := activatedContext(cat, m, "is on for this session")
		if merr == nil {
			text += "\n\n" + ctx
		}
		err = merr
	}
	return Response{JSON: contextOutput(req.Host, "SessionStart", text), Err: err}
}

func prompt(req Request, in input) Response {
	cat, store, err := session(req, in)
	if cat == nil || store == nil {
		return Response{JSON: "{}", Err: err}
	}
	if _, err := store.NewTurn(); err != nil {
		return Response{JSON: "{}", Err: err}
	}
	text, err := promptContext(cat, store, ParseSwitch(in.str("prompt"), cat.IDs()))
	if text == "" {
		return Response{JSON: "{}", Err: err}
	}
	if req.Host == "copilot" {
		base := in.str("transformedPrompt")
		if base == "" {
			base = in.str("prompt")
		}
		return Response{JSON: stringify(jsjson.Obj(jsjson.M("modifiedTransformedPrompt", jsjson.Str(base+"\n\n"+text)))), Err: err}
	}
	return Response{JSON: contextOutput(req.Host, "UserPromptSubmit", text), Err: err}
}

func promptContext(cat *Catalog, store *Store, sw Switch) (string, error) {
	available := strings.Join(cat.IDs(), ", ")
	switch sw.Action {
	case TurnOn:
		m := cat.Find(sw.Mode)
		if err := store.SetMode(m.ID); err != nil {
			return "", err
		}
		return activatedContext(cat, m, "is now on for this session")
	case TurnOff:
		prev := cat.Find(store.Mode())
		if err := store.ClearMode(); err != nil {
			return "", err
		}
		if prev == nil {
			return "No Stuffbucket mode was on for this session.", nil
		}
		return fmt.Sprintf("Stuffbucket %s mode is now off for this session. Its playbook router and playbook gate no longer apply.", prev.Title()), nil
	case Status:
		if m := activeMode(cat, store); m != nil {
			return reminder(m), nil
		}
		return fmt.Sprintf("No Stuffbucket mode is on for this session. Available modes: %s. Turn one on with `/stuffbucket:mode <name>` or \"<name> mode on\".", available), nil
	case UnknownMode:
		return fmt.Sprintf("\"%s\" is not a Stuffbucket mode, so the session's mode is unchanged. Available modes: %s.", sw.Mode, available), nil
	}
	if m := activeMode(cat, store); m != nil {
		return reminder(m), nil
	}
	return "", nil
}

func activatedContext(cat *Catalog, m *Mode, state string) (string, error) {
	body, err := cat.Body(m)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("Stuffbucket %s mode %s. The %s skill follows; it governs every request until the mode is turned off.\n\n<%s>\n%s\n</%s>\n\n%s",
		m.Title(), state, m.SkillName(), m.SkillName(), body, m.SkillName(), reminder(m)), nil
}

func reminder(m *Mode) string {
	return fmt.Sprintf("Stuffbucket %s mode is on for this session; `/stuffbucket:mode off` or \"%s mode off\" turns it off. "+
		"Before any file change or command for this request, the matching %s playbook is loaded with the Stuffbucket get_skill tool and then followed; "+
		"the first file change or command in a request without one is refused once, and a retry is allowed. If get_skill is unavailable, say so and continue the work. "+
		"If the %s skill is not in context (for example after compaction), load it with get_skill first. Playbooks: %s.",
		m.Title(), m.ID, m.Title(), m.SkillName(), strings.Join(m.Playbooks, ", "))
}

// Tools that change files or run commands, by host tool name (lowercased).
var workTools = map[string]bool{
	// Claude Code
	"bash": true, "powershell": true, "edit": true, "write": true, "multiedit": true, "notebookedit": true,
	// Copilot CLI
	"apply_patch": true, "create": true, "str_replace_editor": true, "write_bash": true, "write_powershell": true, "shell": true,
}

// isGetSkill matches this plugin's get_skill tool on every host:
// mcp__plugin_stuffbucket_skills__get_skill (Claude plugin),
// mcp__stuffbucket__get_skill (local configuration), stuffbucket-get_skill (Copilot).
func isGetSkill(tool string) bool {
	t := strings.ToLower(tool)
	return strings.Contains(t, "stuffbucket") && strings.HasSuffix(t, "get_skill")
}

func preTool(req Request, in input) Response {
	cat, store, err := session(req, in)
	m := activeMode(cat, store)
	if m == nil {
		return Response{JSON: "{}", Err: err}
	}
	turn := store.Turn()
	tool := in.str("tool_name", "toolName")
	if isGetSkill(tool) {
		name := in.toolArgs().Get("name")
		if name.Kind == jsjson.String {
			skill := name.S[strings.LastIndex(name.S, "/")+1:]
			if m.hasPlaybook(skill) {
				return Response{JSON: "{}", Err: store.MarkLoaded(turn)}
			}
		}
		return Response{JSON: "{}"}
	}
	if !workTools[strings.ToLower(tool)] || store.LoadedTurn() == turn || store.GatedTurn() == turn {
		return Response{JSON: "{}"}
	}
	if err := store.MarkGated(turn); err != nil {
		return Response{JSON: "{}", Err: err}
	}
	reason := fmt.Sprintf("Stuffbucket %s mode is on and no %s playbook has been loaded for this request. "+
		"Choose the playbook that matches the request from the %s router, load it with the Stuffbucket get_skill tool (for example name \"%s\"), "+
		"follow it, then retry this action. This check refuses only once per request: if get_skill is unavailable, say so and retry the action. Playbooks: %s.",
		m.Title(), m.Title(), m.SkillName(), m.Playbooks[0], strings.Join(m.Playbooks, ", "))
	if req.Host == "copilot" {
		return Response{JSON: stringify(jsjson.Obj(
			jsjson.M("permissionDecision", jsjson.Str("deny")),
			jsjson.M("permissionDecisionReason", jsjson.Str(reason)),
		))}
	}
	return Response{JSON: stringify(jsjson.Obj(jsjson.M("hookSpecificOutput", jsjson.Obj(
		jsjson.M("hookEventName", jsjson.Str("PreToolUse")),
		jsjson.M("permissionDecision", jsjson.Str("deny")),
		jsjson.M("permissionDecisionReason", jsjson.Str(reason)),
	))))}
}

func subagentStart(req Request, in input) Response {
	cat, store, err := session(req, in)
	m := activeMode(cat, store)
	if m == nil {
		return Response{JSON: "{}", Err: err}
	}
	section, err := cat.ContractSection(m)
	if err != nil {
		return Response{JSON: "{}", Err: err}
	}
	text := fmt.Sprintf("Stuffbucket %s mode is on in the delegating session. This delegate follows the %s contract:\n\n%s",
		m.Title(), m.Title(), section)
	return Response{JSON: contextOutput(req.Host, "SubagentStart", text)}
}

func contextOutput(host, event, text string) string {
	if host == "copilot" {
		return stringify(jsjson.Obj(jsjson.M("additionalContext", jsjson.Str(text))))
	}
	return stringify(jsjson.Obj(jsjson.M("hookSpecificOutput", jsjson.Obj(
		jsjson.M("hookEventName", jsjson.Str(event)),
		jsjson.M("additionalContext", jsjson.Str(text)),
	))))
}

func stringify(v jsjson.Value) string {
	s, _ := jsjson.Stringify(v, "")
	return s
}

// ReadInput reads the hook payload; hosts pipe JSON on stdin.
func ReadInput(r io.Reader) []byte {
	data, _ := io.ReadAll(io.LimitReader(r, 1<<20))
	return data
}
