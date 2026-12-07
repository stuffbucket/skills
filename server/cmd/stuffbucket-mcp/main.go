// Treat Windows directory junctions as symbolic links, as Go did before 1.23, so
// filepath.EvalSymlinks resolves a plugin root reached through a junction (for
// example a relocated %USERPROFILE%\.claude) instead of failing with "not a
// directory". Junctions inside a skill are still refused as symlinks.
//go:debug winsymlink=0
//go:debug winreadlinkvolume=0

// Command stuffbucket-mcp is the Stuffbucket skill-router MCP server.
//
//	stuffbucket-mcp <rootDir>                     serve MCP over stdio
//	stuffbucket-mcp session-start [--host H]      print the SessionStart hook output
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

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stuffbucket/skills/server/internal/mcpserver"
	"github.com/stuffbucket/skills/server/internal/policy"
	"github.com/stuffbucket/skills/server/internal/router"
	"github.com/stuffbucket/skills/server/internal/stdio"
)

func main() {
	os.Exit(run(os.Args[1:], os.Stdin, os.Stdout, os.Stderr))
}

func run(args []string, stdin io.Reader, stdout, stderr io.Writer) int {
	if len(args) > 0 && args[0] == "session-start" {
		return sessionStart(args[1:], stdout, stderr)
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

func sessionStart(args []string, stdout, stderr io.Writer) int {
	host := ""
	for i := 0; i < len(args); i++ {
		switch {
		case args[i] == "--host" && i+1 < len(args):
			host = args[i+1]
			i++
		case len(args[i]) > 7 && args[i][:7] == "--host=":
			host = args[i][7:]
		default:
			fmt.Fprintf(stderr, "stuffbucket: session-start: unexpected argument %q\n", args[i])
			return 2
		}
	}
	if host == "" && len(args) > 0 {
		fmt.Fprintln(stderr, "stuffbucket: session-start: --host requires a value (claude or copilot)")
		return 2
	}
	out, err := policy.SessionStart(host)
	if err != nil {
		fmt.Fprintf(stderr, "stuffbucket: session-start: %s\n", err.Error())
		return 2
	}
	fmt.Fprintln(stdout, out)
	return 0
}
