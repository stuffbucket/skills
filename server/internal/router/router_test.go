package router

import (
	"sort"
	"strings"
	"testing"

	"github.com/stuffbucket/skills/server/internal/jsjson"
)

// Expected strings below were captured from mcp-server.js buildTools() and
// resolveNamespaceConfiguration() over the same index.
const testIndex = `{"namespaces":[{"id":"tauri","description":"Tauri"},{"id":"general","description":"General"},{"id":"empty","description":"Nothing"},{"id":"react","description":"React"}],
"skills":[{"name":"a","namespace":"general"},{"name":"b"},{"name":"t","namespace":"tauri"},{"name":"r","namespace":"react"}]}`

func indexFrom(t *testing.T, text string) *Index {
	t.Helper()
	v, err := jsjson.Parse([]byte(text))
	if err != nil {
		t.Fatal(err)
	}
	idx := &Index{Namespaces: v.Get("namespaces")}
	for _, s := range v.Get("skills").A {
		idx.Skills = append(idx.Skills, skillFrom(s))
	}
	return idx
}

func ptr(s string) *string { return &s }

func TestResolveNamespaces(t *testing.T) {
	idx := indexFrom(t, testIndex)
	cases := []struct {
		env     *string
		enabled []string
		err     string
	}{
		{nil, []string{"tauri", "general", "react"}, ""},
		{ptr(""), []string{"tauri", "general", "react"}, ""},
		{ptr("  ALL "), []string{"tauri", "general", "react"}, ""},
		{ptr("*"), []string{"tauri", "general", "react"}, ""},
		{ptr("none"), []string{}, ""},
		{ptr("React, general react"), []string{"react", "general"}, ""},
		{ptr("react, general"), []string{"react", "general"}, ""},
		{ptr("react, bogus,x"), nil, "STUFFBUCKET_NAMESPACES contains unknown namespaces: bogus, x. Valid namespaces: tauri, general, react"},
		{ptr("empty"), nil, "STUFFBUCKET_NAMESPACES contains unknown namespace: empty. Valid namespaces: tauri, general, react"},
	}
	for _, c := range cases {
		cfg, err := ResolveNamespaces(idx, c.env)
		if c.err != "" {
			if err == nil || err.Error() != c.err {
				t.Errorf("env %v: err %v, want %q", c.env, err, c.err)
			}
			continue
		}
		if err != nil {
			t.Fatalf("env %v: %v", c.env, err)
		}
		if strings.Join(cfg.EnabledIDs, ",") != strings.Join(c.enabled, ",") {
			t.Errorf("env %v: enabled %q, want %q", c.env, cfg.EnabledIDs, c.enabled)
		}
	}
}

func TestBuildTools(t *testing.T) {
	idx := indexFrom(t, testIndex)
	all, _ := ResolveNamespaces(idx, nil)
	tools := BuildTools(all)
	if tools[0].Description != "Search enabled packaged skills by namespace and intent. Enabled: tauri (1), general (2), react (1). Omit arguments to browse all enabled skills." {
		t.Errorf("list description: %s", tools[0].Description)
	}
	wantList := `{"type":"object","properties":{"query":{"type":"string","description":"Keyword to filter skills by name, description, or tags. Omit to return all in the selected namespaces."},"namespaces":{"type":"array","description":"Enabled namespace IDs to include as a union. Omit to search all enabled namespaces.","items":{"type":"string","enum":["tauri","general","react"]},"uniqueItems":true}},"additionalProperties":false}`
	if tools[0].InputSchema != wantList {
		t.Errorf("list schema:\n%s\nwant\n%s", tools[0].InputSchema, wantList)
	}
	wantGet := `{"type":"object","properties":{"name":{"type":"string","description":"Skill name or qualified namespace/name, e.g. git-workflow-skill or general/git-workflow-skill."},"namespace":{"type":"string","description":"Optional namespace used to disambiguate a skill name.","enum":["tauri","general","react"]},"resource":{"type":"string","description":"Optional relative file under references/, scripts/, assets/, or templates/. Omit to load SKILL.md."},"execute":{"type":"boolean","description":"Set true to execute the selected scripts/ resource. This is explicit and never implied by retrieval.","default":false},"scriptArgs":{"type":"array","description":"Arguments passed verbatim to an explicitly executed script without shell interpolation.","items":{"type":"string","maxLength":4096},"maxItems":32}},"required":["name"],"additionalProperties":false}`
	if tools[1].InputSchema != wantGet {
		t.Errorf("get schema:\n%s\nwant\n%s", tools[1].InputSchema, wantGet)
	}

	ordered, _ := ResolveNamespaces(idx, ptr("react, general"))
	tools = BuildTools(ordered)
	if !strings.Contains(tools[0].Description, "Enabled: general (2), react (1).") ||
		!strings.Contains(tools[0].InputSchema, `"enum":["react","general"]`) {
		t.Errorf("ordered namespaces: %s / %s", tools[0].Description, tools[0].InputSchema)
	}

	none, _ := ResolveNamespaces(idx, ptr("none"))
	tools = BuildTools(none)
	wantNoneList := `{"type":"object","properties":{"query":{"type":"string","description":"Keyword to filter skills by name, description, or tags. Omit to return all in the selected namespaces."}},"additionalProperties":false}`
	if tools[0].Description != "Search enabled packaged skills by namespace and intent. Enabled: none. Omit arguments to browse all enabled skills." ||
		tools[0].InputSchema != wantNoneList || strings.Contains(tools[1].InputSchema, `"namespace"`) {
		t.Errorf("none: %s / %s / %s", tools[0].Description, tools[0].InputSchema, tools[1].InputSchema)
	}
}

func TestLocaleCompare(t *testing.T) {
	names := []string{"tauri-windows", "tauri", "tauri-2", "tauri-a", "Tauri-b", "tauri_x", "tauri-windows-x", "tauri-win", "tauri.z", "a"}
	sort.SliceStable(names, func(i, j int) bool { return localeCompare(names[i], names[j]) < 0 })
	// Order from Array.prototype.sort with localeCompare under Node/ICU.
	want := "a,tauri,tauri_x,tauri-2,tauri-a,Tauri-b,tauri-win,tauri-windows,tauri-windows-x,tauri.z"
	if got := strings.Join(names, ","); got != want {
		t.Errorf("got  %s\nwant %s", got, want)
	}
}

func TestExtname(t *testing.T) {
	cases := map[string]string{
		"/a/b/c.PNG":    ".PNG",
		"/a/b/.png":     "",
		"/a/b/x.":       ".",
		"/a/b/x.tar.gz": ".gz",
		"/a/b.d/c":      "",
		"/a/b/..":       "",
		"/a/b/...":      ".",
	}
	for in, want := range cases {
		if got := extname(in); got != want {
			t.Errorf("extname(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestEncodeURIComponent(t *testing.T) {
	if got := encodeURIComponent("a b/ü!~*'()?#[]"); got != "a%20b%2F%C3%BC!~*'()%3F%23%5B%5D" {
		t.Errorf("got %s", got)
	}
}

func TestExplicitlyNamesSkill(t *testing.T) {
	mode := &Skill{Name: "rigor-mode"}
	if !explicitlyNamesSkill("Use Rigor mode", mode) || explicitlyNamesSkill("rigour", mode) {
		t.Error("mode skill")
	}
	// The mode name is an ordinary word, so it alone does not name the skill.
	if explicitlyNamesSkill("add more rigor to my test suite", mode) {
		t.Error("mode skill named by its first word alone")
	}
	fix := &Skill{Name: "rigor-bug-fix"}
	if !explicitlyNamesSkill("rigor bug fix please", fix) || explicitlyNamesSkill("rigor bug", fix) {
		t.Error("multi-token skill")
	}
}
