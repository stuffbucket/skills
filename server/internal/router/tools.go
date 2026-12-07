package router

import (
	_ "embed"
	"fmt"
	"strings"

	"github.com/stuffbucket/skills/server/internal/jsjson"
)

// toolsJSON holds the static tool definitions. BuildTools layers the enabled
// namespace choices on top without changing the two-tool contract. Generators
// read this file directly, so it must stay plain JSON.
//
//go:embed tools.json
var toolsJSON []byte

type ToolDef struct {
	Name        string
	Description string
	InputSchema string // JSON text, key order as published by the JS server
}

func staticTools() []jsjson.Value {
	v, err := jsjson.Parse(toolsJSON)
	if err != nil || v.Kind != jsjson.Array || len(v.A) != 2 {
		panic(fmt.Sprintf("router: invalid embedded tools.json: %v", err))
	}
	return v.A
}

// set replaces an existing member in place or appends a new one, which is
// how `{...obj, key: value}` orders keys.
func set(obj jsjson.Value, key string, val jsjson.Value) jsjson.Value {
	out := jsjson.Value{Kind: jsjson.Object, O: make([]jsjson.Member, 0, len(obj.O)+1)}
	replaced := false
	for _, m := range obj.O {
		if m.Key == key {
			out.O = append(out.O, jsjson.M(key, val))
			replaced = true
			continue
		}
		out.O = append(out.O, m)
	}
	if !replaced {
		out.O = append(out.O, jsjson.M(key, val))
	}
	return out
}

func without(obj jsjson.Value, key string) jsjson.Value {
	out := jsjson.Value{Kind: jsjson.Object, O: []jsjson.Member{}}
	for _, m := range obj.O {
		if m.Key != key {
			out.O = append(out.O, m)
		}
	}
	return out
}

// BuildTools is buildTools() from mcp-server.js.
func BuildTools(cfg *NamespaceConfig) []ToolDef {
	tools := staticTools()
	list, get := tools[0], tools[1]

	var summary []string
	for _, ns := range cfg.EnabledInventory {
		summary = append(summary, fmt.Sprintf("%s (%d)", ns.ID, ns.Count))
	}
	namespaceSummary := strings.Join(summary, ", ")
	if namespaceSummary == "" {
		namespaceSummary = "none"
	}

	listProps := list.Get("inputSchema").Get("properties")
	getProps := get.Get("inputSchema").Get("properties")
	if len(cfg.EnabledIDs) > 0 {
		ids := make([]jsjson.Value, len(cfg.EnabledIDs))
		for i, id := range cfg.EnabledIDs {
			ids[i] = jsjson.Str(id)
		}
		namespaces := listProps.Get("namespaces")
		namespaces = set(namespaces, "items", set(namespaces.Get("items"), "enum", jsjson.Arr(ids...)))
		listProps = set(listProps, "namespaces", namespaces)
		getProps = set(getProps, "namespace", set(getProps.Get("namespace"), "enum", jsjson.Arr(ids...)))
	} else {
		listProps = without(listProps, "namespaces")
		getProps = without(getProps, "namespace")
	}

	listSchema, _ := jsjson.Stringify(set(list.Get("inputSchema"), "properties", listProps), "")
	getSchema, _ := jsjson.Stringify(set(get.Get("inputSchema"), "properties", getProps), "")
	return []ToolDef{
		{
			Name: list.Get("name").S,
			Description: list.Get("description").S + " Enabled: " + namespaceSummary + ". " +
				"Omit arguments to browse all enabled skills.",
			InputSchema: listSchema,
		},
		{
			Name:        get.Get("name").S,
			Description: get.Get("description").S,
			InputSchema: getSchema,
		},
	}
}
