package hooks

import (
	"regexp"
	"strings"
)

// Action is what a prompt asks of the session's mode.
type Action int

const (
	NoSwitch Action = iota
	TurnOn
	TurnOff
	Status
	UnknownMode
)

// Switch is a parsed mode request.
type Switch struct {
	Action Action
	Mode   string // the mode to turn on, or the unknown name
}

// The plugin command reaches the hooks as raw text on both hosts, e.g.
// "/stuffbucket:mode poteto", so the hook applies it whether or not the host
// expands the command.
var commandRe = regexp.MustCompile(`(?i)^\s*/(?:stuffbucket:)?mode(?:\s+([^\s]+))?\s*$`)

// directiveRe matches the mode command's own body line, "stuffbucket-mode: <arg>".
// Copilot CLI's interactive mode expands the command before the prompt hook runs,
// so the argument reaches the hook only through this line.
var directiveRe = regexp.MustCompile(`(?im)^[ \t]*stuffbucket-mode:[ \t]*([^\s]*)[ \t]*$`)

// ParseSwitch reads a mode request from a prompt. The command form takes
// precedence; then turning a mode off; then turning one on.
//
//	/stuffbucket:mode poteto | off | (no argument: status)
//	stuffbucket-mode: poteto | off | (empty: status)     the expanded command body
//	use|enable|start|enter|switch to|turn on <mode> mode,  <mode> mode on
//	disable|stop|exit|leave|end|turn off <mode> mode,  <mode> mode off,  mode off
func ParseSwitch(prompt string, ids []string) Switch {
	m := commandRe.FindStringSubmatch(prompt)
	if m == nil {
		m = directiveRe.FindStringSubmatch(prompt)
	}
	if m != nil {
		arg := strings.ToLower(m[1])
		switch {
		case arg == "":
			return Switch{Action: Status}
		case arg == "off" || arg == "none":
			return Switch{Action: TurnOff}
		case contains(ids, arg):
			return Switch{Action: TurnOn, Mode: arg}
		default:
			return Switch{Action: UnknownMode, Mode: arg}
		}
	}
	if len(ids) == 0 {
		return Switch{}
	}
	alt := make([]string, len(ids))
	for i, id := range ids {
		alt[i] = regexp.QuoteMeta(id)
	}
	names := "(" + strings.Join(alt, "|") + ")"
	off := regexp.MustCompile(`(?i)\b(?:(?:disable|stop|exit|leave|end|turn\s+off)\s+(?:the\s+)?` + names + `\s+mode|` + names + `\s+mode\s+off|mode\s+off)\b`)
	if off.MatchString(prompt) {
		return Switch{Action: TurnOff}
	}
	on := regexp.MustCompile(`(?i)\b(?:(?:use|enable|start|enter|switch\s+to|turn\s+on)\s+(?:the\s+)?` + names + `\s+mode|` + names + `\s+mode\s+on)\b`)
	if m := on.FindStringSubmatch(prompt); m != nil {
		for _, g := range m[1:] {
			if g != "" {
				return Switch{Action: TurnOn, Mode: strings.ToLower(g)}
			}
		}
	}
	return Switch{}
}

func contains(list []string, s string) bool {
	for _, v := range list {
		if v == s {
			return true
		}
	}
	return false
}
