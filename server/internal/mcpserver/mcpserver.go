// Package mcpserver wires the router into the official MCP Go SDK.
package mcpserver

import (
	"context"
	"encoding/json"
	"log/slog"
	"strings"

	"github.com/modelcontextprotocol/go-sdk/jsonrpc"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stuffbucket/skills/server/internal/jsjson"
	"github.com/stuffbucket/skills/server/internal/policy"
	"github.com/stuffbucket/skills/server/internal/router"
	"github.com/stuffbucket/skills/server/internal/stdio"
)

func boolPtr(b bool) *bool { return &b }

func New(r *router.Router, logger *slog.Logger) *mcp.Server {
	server := mcp.NewServer(
		&mcp.Implementation{Name: "skill-router", Version: r.Version},
		&mcp.ServerOptions{
			Instructions: policy.Text,
			Logger:       logger,
			// Advertise only tools, with a fixed list: the server implements no
			// MCP logging (deprecated by SEP-2577) and never changes its tools.
			Capabilities: &mcp.ServerCapabilities{Tools: &mcp.ToolCapabilities{}},
		},
	)

	annotations := map[string]*mcp.ToolAnnotations{
		"list_skills": {ReadOnlyHint: true},
		"get_skill": {
			ReadOnlyHint:    false,
			DestructiveHint: boolPtr(false),
			OpenWorldHint:   boolPtr(false),
		},
	}
	for _, def := range r.Tools() {
		name := def.Name
		server.AddTool(&mcp.Tool{
			Name:        def.Name,
			Description: def.Description,
			InputSchema: json.RawMessage(def.InputSchema),
			Annotations: annotations[def.Name],
		}, func(ctx context.Context, req *mcp.CallToolRequest) (*mcp.CallToolResult, error) {
			return call(r, name, req.Params.Arguments)
		})
	}

	// The JS server implemented only the methods below, answered every other
	// call with "method not found", and answered calls to unknown tools with
	// an isError result rather than a JSON-RPC error.
	server.AddReceivingMiddleware(func(next mcp.MethodHandler) mcp.MethodHandler {
		return func(ctx context.Context, method string, req mcp.Request) (mcp.Result, error) {
			switch {
			case method == "initialize", method == "ping", method == "tools/list",
				strings.HasPrefix(method, "notifications/"):
				return next(ctx, method, req)
			case method != "tools/call":
				return nil, &jsonrpc.Error{Code: jsonrpc.CodeMethodNotFound, Message: "Method not found: " + method}
			}
			ctr, ok := req.(*mcp.CallToolRequest)
			if !ok || ctr.Params == nil {
				return next(ctx, method, req)
			}
			switch ctr.Params.Name {
			case "list_skills", "get_skill":
				return next(ctx, method, req)
			}
			name := ctr.Params.Name
			if len(name) > 0 && name[:1] == stdio.UnknownToolPrefix {
				name = name[1:]
			}
			return toResult(router.Result{
				Content: []router.Block{{Text: "Unknown tool: " + name}},
				IsError: true,
			}), nil
		}
	})
	return server
}

func call(r *router.Router, name string, raw json.RawMessage) (*mcp.CallToolResult, error) {
	args := jsjson.Value{}
	if len(raw) > 0 {
		if v, err := jsjson.Parse(raw); err == nil {
			args = v
		}
	}
	res, err := r.Call(name, args)
	if err != nil {
		return nil, &jsonrpc.Error{Code: jsonrpc.CodeParseError, Message: err.Error()}
	}
	return toResult(res), nil
}

func toResult(res router.Result) *mcp.CallToolResult {
	out := &mcp.CallToolResult{IsError: res.IsError, Content: []mcp.Content{}}
	for _, b := range res.Content {
		if b.IsResource {
			out.Content = append(out.Content, &mcp.EmbeddedResource{Resource: &mcp.ResourceContents{
				URI:      b.URI,
				MIMEType: b.MIMEType,
				Blob:     b.Blob,
			}})
			continue
		}
		out.Content = append(out.Content, &mcp.TextContent{Text: b.Text})
	}
	return out
}
