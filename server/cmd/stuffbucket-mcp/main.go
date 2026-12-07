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
// Hook events are session-start, prompt, pre-tool and subagent-start; H is
// claude (the default) or copilot, and R is the plugin root, which enables the
// session modes. A hook reads the host's JSON payload on stdin and always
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
	host, root := "claude", ""
	for i := 0; i < len(args); i++ {
		name, value, hasValue := strings.Cut(args[i], "=")
		if !hasValue && (name == "--host" || name == "--root") {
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
	res := hooks.Handle(hooks.Request{Event: event, Host: host, Root: root, Input: input})
	if res.Err != nil {
		fmt.Fprintf(stderr, "stuffbucket: %s: %s\n", event, res.Err.Error())
	}
	fmt.Fprintln(stdout, res.JSON)
	return 0
}

// isPipe reports whether f is not an interactive terminal, so reading it
// cannot wait on a person typing.
func isPipe(f *os.File) bool {
	st, err := f.Stat()
	return err == nil && st.Mode()&os.ModeCharDevice == 0
}
