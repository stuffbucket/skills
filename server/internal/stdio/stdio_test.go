package stdio

import (
	"bytes"
	"context"
	"strings"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/jsonrpc"
)

func TestDecodeLine(t *testing.T) {
	cases := []struct {
		line      string
		wantMsg   bool
		wantReply string
	}{
		{"", false, `"code":-32700`},
		{"{not json", false, `"code":-32700`},
		{"null", false, `Cannot destructure`},
		{"42", false, ""},
		{"[1,2]", false, ""},
		{`{"id":1,"method":"ping"}`, true, ""},
		{`{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{}}`, true, ""},
	}
	for _, c := range cases {
		msg, reply := decodeLine(c.line)
		if (msg != nil) != c.wantMsg || (c.wantReply == "") != (reply == nil) ||
			(reply != nil && !strings.Contains(string(reply), c.wantReply)) {
			t.Errorf("%q: msg %v reply %s", c.line, msg, reply)
		}
	}
	msg, _ := decodeLine(`{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":5}}`)
	if req, ok := msg.(*jsonrpc.Request); !ok || !strings.Contains(string(req.Params), `"\u00005"`) {
		t.Errorf("non-string tool name not normalized: %v", msg)
	}
}

// Read must not hand out the next request until the previous call has
// been answered, which keeps processing sequential and replies ordered.
func TestReadWaitsForReply(t *testing.T) {
	in := strings.NewReader("{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}\n{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"ping\"}\n")
	var out bytes.Buffer
	c, _ := (&Transport{In: in, Out: &out}).Connect(context.Background())
	ctx := context.Background()
	first, err := c.Read(ctx)
	if err != nil {
		t.Fatal(err)
	}
	got := make(chan jsonrpc.Message, 1)
	go func() {
		m, _ := c.Read(ctx)
		got <- m
	}()
	select {
	case <-got:
		t.Fatal("second request read before the first was answered")
	case <-time.After(50 * time.Millisecond):
	}
	resp := &jsonrpc.Response{ID: first.(*jsonrpc.Request).ID, Result: []byte("{}")}
	if err := c.Write(ctx, resp); err != nil {
		t.Fatal(err)
	}
	select {
	case m := <-got:
		if m.(*jsonrpc.Request).ID.Raw() != int64(2) {
			t.Errorf("unexpected second message %v", m)
		}
	case <-time.After(time.Second):
		t.Fatal("second request not delivered")
	}
}
