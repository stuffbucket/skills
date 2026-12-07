// Package stdio is the server's newline-delimited JSON-RPC transport. It
// reproduces the JS server's line handling on top of the MCP SDK: requests
// are processed strictly one at a time in arrival order (the next line is
// not read until the previous call has been answered), every call read
// before end of input is answered before the session ends, and a line that
// is not valid JSON gets a -32700 response instead of ending the session.
package stdio

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"io"
	"strings"
	"sync"

	"github.com/modelcontextprotocol/go-sdk/jsonrpc"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stuffbucket/skills/server/internal/jsjson"
)

type Transport struct {
	In  io.Reader
	Out io.Writer
}

func (t *Transport) Connect(context.Context) (mcp.Connection, error) {
	c := &conn{
		out:    t.Out,
		lines:  make(chan lineOrErr),
		closed: make(chan struct{}),
	}
	go c.readLoop(bufio.NewReaderSize(t.In, 64*1024))
	return c, nil
}

type lineOrErr struct {
	line string
	err  error
}

type conn struct {
	out     io.Writer
	writeMu sync.Mutex

	lines chan lineOrErr

	mu        sync.Mutex
	pendingID jsonrpc.ID
	pending   chan struct{} // closed when the outstanding call is answered

	closeOnce sync.Once
	closed    chan struct{}
}

func (c *conn) readLoop(r *bufio.Reader) {
	for {
		line, err := r.ReadString('\n')
		if line != "" || err == nil {
			line = strings.TrimSuffix(strings.TrimSuffix(line, "\n"), "\r")
			select {
			case c.lines <- lineOrErr{line: line}:
			case <-c.closed:
				return
			}
		}
		if err != nil {
			select {
			case c.lines <- lineOrErr{err: err}:
			case <-c.closed:
			}
			return
		}
	}
}

func (c *conn) SessionID() string { return "" }

func (c *conn) Close() error {
	c.closeOnce.Do(func() { close(c.closed) })
	return nil
}

func (c *conn) waitIdle(ctx context.Context) error {
	c.mu.Lock()
	pending := c.pending
	c.mu.Unlock()
	if pending == nil {
		return nil
	}
	select {
	case <-pending:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	case <-c.closed:
		return io.EOF
	}
}

func (c *conn) Read(ctx context.Context) (jsonrpc.Message, error) {
	for {
		if err := c.waitIdle(ctx); err != nil {
			return nil, err
		}
		var next lineOrErr
		select {
		case next = <-c.lines:
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-c.closed:
			return nil, io.EOF
		}
		if next.err != nil {
			return nil, next.err
		}
		msg, reply := decodeLine(next.line)
		if reply != nil {
			if err := c.writeRaw(reply); err != nil {
				return nil, err
			}
			continue
		}
		if msg == nil {
			continue
		}
		if req, ok := msg.(*jsonrpc.Request); ok && req.IsCall() {
			c.mu.Lock()
			c.pendingID = req.ID
			c.pending = make(chan struct{})
			c.mu.Unlock()
		}
		return msg, nil
	}
}

func parseErrorReply(message string) []byte {
	reply, _ := json.Marshal(map[string]any{
		"jsonrpc": "2.0",
		"id":      nil,
		"error":   map[string]any{"code": jsonrpc.CodeParseError, "message": "Parse error: " + message},
	})
	return reply
}

// UnknownToolPrefix marks a tools/call whose name was not a string; the
// rest of the name is what the JS server's template literal printed.
const UnknownToolPrefix = "\x00"

// decodeLine mirrors the JS server's per-line handling: invalid JSON (and
// a bare null, which the JS handler could not destructure) gets a parse
// error reply; other non-object JSON is ignored; objects are dispatched
// whether or not they carry "jsonrpc": "2.0".
func decodeLine(line string) (jsonrpc.Message, []byte) {
	trimmed := strings.TrimSpace(line)
	if trimmed == "" {
		return nil, parseErrorReply("Unexpected end of JSON input")
	}
	if !json.Valid([]byte(trimmed)) {
		var probe any
		err := json.Unmarshal([]byte(trimmed), &probe)
		if err == nil {
			err = errors.New("unexpected non-whitespace character after JSON")
		}
		return nil, parseErrorReply(err.Error())
	}
	if trimmed == "null" {
		return nil, parseErrorReply("Cannot destructure property 'method' of 'request' as it is null.")
	}
	if trimmed[0] != '{' {
		return nil, nil
	}
	var obj map[string]json.RawMessage
	if err := json.Unmarshal([]byte(trimmed), &obj); err != nil {
		return nil, parseErrorReply(err.Error())
	}
	changed := false
	if string(obj["jsonrpc"]) != `"2.0"` {
		obj["jsonrpc"] = json.RawMessage(`"2.0"`)
		changed = true
	}
	if string(obj["method"]) == `"tools/call"` {
		if params, ok := normalizeToolCall(obj["params"]); ok {
			obj["params"] = params
			changed = true
		}
	}
	data := []byte(trimmed)
	if changed {
		var err error
		if data, err = json.Marshal(obj); err != nil {
			return nil, parseErrorReply(err.Error())
		}
	}
	msg, err := jsonrpc.DecodeMessage(data)
	if err != nil {
		return nil, parseErrorReply(err.Error())
	}
	return msg, nil
}

// normalizeToolCall rewrites tools/call params whose tool name the JS server
// would not have read as a string (`params && params.name`), so the SDK
// still routes the call and the reply can name the tool as JS did.
func normalizeToolCall(raw json.RawMessage) (json.RawMessage, bool) {
	var params jsjson.Value
	if len(raw) > 0 {
		v, err := jsjson.Parse(raw)
		if err != nil {
			return nil, false
		}
		params = v
	}
	var display string
	switch {
	case !params.Truthy():
		display = params.ToString()
	case params.Kind == jsjson.Object:
		name := params.Get("name")
		if name.Kind == jsjson.String {
			return nil, false
		}
		display = name.ToString()
	default:
		display = "undefined"
	}
	out, err := json.Marshal(map[string]string{"name": UnknownToolPrefix + display})
	if err != nil {
		return nil, false
	}
	return out, true
}

func (c *conn) writeRaw(data []byte) error {
	c.writeMu.Lock()
	defer c.writeMu.Unlock()
	_, err := c.out.Write(append(data, '\n'))
	return err
}

func (c *conn) Write(ctx context.Context, msg jsonrpc.Message) error {
	data, err := jsonrpc.EncodeMessage(msg)
	if err != nil {
		return err
	}
	if err := c.writeRaw(data); err != nil {
		return err
	}
	if resp, ok := msg.(*jsonrpc.Response); ok {
		c.mu.Lock()
		if c.pending != nil && resp.ID == c.pendingID {
			close(c.pending)
			c.pending = nil
		}
		c.mu.Unlock()
	}
	return nil
}
