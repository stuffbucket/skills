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
// "/stuffbucket:mode rigor", so the hook applies it whether or not the host
// expands the command.
var commandRe = regexp.MustCompile(`(?i)^\s*/(?:stuffbucket:)?mode(?:\s+([^\s]+))?\s*$`)

// directiveRe matches the mode command's own body line, "stuffbucket-mode: <arg>".
// Copilot CLI's interactive mode expands the command before the prompt hook runs,
// so the argument reaches the hook only through this line.
var directiveRe = regexp.MustCompile(`(?im)^[ \t]*stuffbucket-mode:[ \t]*([^\s]*)[ \t]*$`)

// ParseSwitch reads a mode request from a prompt. The command form takes
// precedence; then turning a mode off; then turning one on.
//
//	/stuffbucket:mode rigor | off | (no argument: status)
//	stuffbucket-mode: rigor | off | (empty: status)     the expanded command body
//	use|enable|start|enter|switch to|turn on <mode> mode,  <mode> mode on
//	disable|stop|exit|leave|end|turn off <mode> mode,  <mode> mode off,  mode off
//
// A spoken form does not count when the words after it place the mode in
// something else, because mode ids can be ordinary words: "switch to design
// mode in Figma" and "use the design mode toggle" leave the session unchanged.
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
	if spokenSwitch(off, prompt) != nil {
		return Switch{Action: TurnOff}
	}
	on := regexp.MustCompile(`(?i)\b(?:(?:use|enable|start|enter|switch\s+to|turn\s+on)\s+(?:the\s+)?` + names + `\s+mode|` + names + `\s+mode\s+on)\b`)
	if m := spokenSwitch(on, prompt); m != nil {
		for i := 2; i+1 < len(m); i += 2 {
			if m[i] >= 0 {
				return Switch{Action: TurnOn, Mode: strings.ToLower(prompt[m[i]:m[i+1]])}
			}
		}
	}
	return Switch{}
}

// elsewhereRe matches the words right after a spoken mode phrase when they put
// the mode in another product or object ("in Figma", "of the editor") or make
// it a control's name ("toggle", "setting").
var elsewhereRe = regexp.MustCompile(`(?i)^(?:\s+(?:in|inside|within|of)\s+(?:(?:this|the|our|my|current)\s+)?(\S+)|[ \t-]+(?:toggle|button|switch|settings?|options?|menu|panel|tabs?|view|attribute|property|flag|icon|selector|picker|bar)\b)`)

// sessionPlaceRe names places that still mean this agent session, as in
// "use rigor mode in this session".
var sessionPlaceRe = regexp.MustCompile(`(?i)^(?:session|chat|conversation|thread|repo|repository|project|workspace|codebase)\b`)

// spokenSwitch returns the submatch indexes of the first match of re that is
// not placed elsewhere, or nil.
func spokenSwitch(re *regexp.Regexp, prompt string) []int {
	for _, m := range re.FindAllStringSubmatchIndex(prompt, -1) {
		e := elsewhereRe.FindStringSubmatch(prompt[m[1]:])
		if e == nil || (e[1] != "" && sessionPlaceRe.MatchString(e[1])) {
			return m
		}
	}
	return nil
}

func contains(list []string, s string) bool {
	for _, v := range list {
		if v == s {
			return true
		}
	}
	return false
}
