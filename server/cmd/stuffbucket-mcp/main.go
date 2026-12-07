// Treat Windows directory junctions as symbolic links, as Go did before 1.23, so
// filepath.EvalSymlinks resolves a plugin root reached through a junction (for
// example a relocated %USERPROFILE%\.claude) instead of failing with "not a
// directory". Junctions inside a skill are still refused as symlinks.
//go:debug winsymlink=0
//go:debug winreadlinkvolume=0

// Command stuffbucket-mcp is the Stuffbucket skill-router MCP server.
//
//	stuffbucket-mcp <rootDir>                             serve MCP over stdio
//	stuffbucket-mcp hook <event> [--host H] [--root R]    run a host hook event
//	stuffbucket-mcp session-start [--host H] [--root R]   same as: hook session-start
//
// Hook events are session-start, prompt, pre-tool, subagent-start and
// session-end; H is
// claude (the default) or copilot, and R is the plugin root, which enables the
// session modes. --host-pid names the host process when a shell sits between
// it and this binary (Copilot CLI); it defaults to the parent process. A hook reads the host's JSON payload on stdin and always
// exits 0 once its arguments are valid, so a failure never blocks the host.
//
// <rootDir> is the repository root or an installed plugin root. The server
// logs only to stderr; stdout carries JSON-RPC.
package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"strconv"
	"strings"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stuffbucket/skills/server/internal/hooks"
	"github.com/stuffbucket/skills/server/internal/mcpserver"
	"github.com/stuffbucket/skills/server/internal/router"
	"github.com/stuffbucket/skills/server/internal/stdio"
)

func main() {
	os.Exit(run(os.Args[1:], os.Stdin, os.Stdout, os.Stderr))
}

func run(args []string, stdin io.Reader, stdout, stderr io.Writer) int {
	if len(args) > 0 && args[0] == "session-start" {
		return hook("session-start", args[1:], stdin, stdout, stderr)
	}
	if len(args) > 0 && args[0] == "hook" {
		if len(args) < 2 || !hooks.ValidEvent(args[1]) {
			fmt.Fprintf(stderr, "stuffbucket: hook: expected an event (%s)\n", strings.Join(hooks.Events, ", "))
			return 2
		}
		return hook(args[1], args[2:], stdin, stdout, stderr)
	}

	var rootArg *string
	if len(args) > 0 {
		rootArg = &args[0]
	}
	var namespaces *string
	if v, ok := os.LookupEnv(router.NamespaceEnv); ok {
		namespaces = &v
	}
	r, err := router.New(rootArg, namespaces)
	if err != nil {
		fmt.Fprintf(stderr, "stuffbucket: %s\n", err.Error())
		return 1
	}

	logger := slog.New(slog.NewTextHandler(stderr, &slog.HandlerOptions{Level: slog.LevelWarn}))
	server := mcpserver.New(r, logger)
	err = server.Run(context.Background(), &stdio.Transport{In: stdin, Out: stdout})
	if err != nil && !errors.Is(err, io.EOF) && !errors.Is(err, mcp.ErrConnectionClosed) {
		fmt.Fprintf(stderr, "stuffbucket: %s\n", err.Error())
		return 1
	}
	return 0
}

func hook(event string, args []string, stdin io.Reader, stdout, stderr io.Writer) int {
	host, root, hostPID := "claude", "", os.Getppid()
	for i := 0; i < len(args); i++ {
		name, value, hasValue := strings.Cut(args[i], "=")
		if !hasValue && (name == "--host" || name == "--root" || name == "--host-pid") {
			if i+1 >= len(args) {
				fmt.Fprintf(stderr, "stuffbucket: %s: %s requires a value\n", event, name)
				return 2
			}
			value = args[i+1]
			i++
		}
		switch name {
		case "--host":
			host = value
		case "--root":
			root = value
		case "--host-pid":
			pid, err := strconv.Atoi(strings.TrimSpace(value))
			if err != nil || pid <= 0 {
				fmt.Fprintf(stderr, "stuffbucket: %s: --host-pid must be a process id, got %q\n", event, value)
				return 2
			}
			hostPID = pid
		default:
			fmt.Fprintf(stderr, "stuffbucket: %s: unexpected argument %q\n", event, args[i])
			return 2
		}
	}
	if !hooks.ValidHost(host) {
		fmt.Fprintf(stderr, "stuffbucket: %s: unknown --host %q (expected claude or copilot)\n", event, host)
		return 2
	}
	var input []byte
	if f, ok := stdin.(*os.File); !ok || isPipe(f) {
		input = hooks.ReadInput(stdin)
	}
	logHook(event, host, input)
	res := hooks.Handle(hooks.Request{Event: event, Host: host, Root: root, Input: input, HostPID: hostPID})
	if res.Err != nil {
		fmt.Fprintf(stderr, "stuffbucket: %s: %s\n", event, res.Err.Error())
	}
	fmt.Fprintln(stdout, res.JSON)
	return 0
}

// hookLogEnv names a file that, when set, receives one line per hook call with
// the event, host and the host's raw payload, for diagnosing host behaviour.
const hookLogEnv = "STUFFBUCKET_HOOK_LOG"

func logHook(event, host string, input []byte) {
	path := os.Getenv(hookLogEnv)
	if path == "" {
		return
	}
	f, err := os.OpenFile(path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	if err != nil {
		return
	}
	defer f.Close()
	fmt.Fprintf(f, "%s %s %s\n", event, host, strings.TrimSpace(string(input)))
}

// isPipe reports whether f is not an interactive terminal, so reading it
// cannot wait on a person typing.
func isPipe(f *os.File) bool {
	st, err := f.Stat()
	return err == nil && st.Mode()&os.ModeCharDevice == 0
}
