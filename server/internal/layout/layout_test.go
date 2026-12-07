package layout

import (
	"os"
	"path/filepath"
	"regexp"
	"testing"

	"github.com/stuffbucket/skills/server/internal/jsjson"
)

// Ported from tests/test-router-paths.js: real temporary directories and
// real symlinks.

func mkTmp(t *testing.T) string {
	t.Helper()
	dir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	return dir
}

func write(t *testing.T, file, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func populatePlugin(t *testing.T, pluginRoot string) {
	manifest := `{"name":"stuffbucket","version":"9.9.9"}`
	write(t, filepath.Join(pluginRoot, "plugin.json"), manifest)
	write(t, filepath.Join(pluginRoot, ".claude-plugin", "plugin.json"), manifest)
	write(t, filepath.Join(pluginRoot, "router", "index.json"), `{"skills":[]}`)
	write(t, filepath.Join(pluginRoot, "router", "semantic-index.json"), `{}`)
	write(t, filepath.Join(pluginRoot, "catalog", "alpha", "SKILL.md"), "# alpha\n")
	write(t, filepath.Join(pluginRoot, "catalog", "alpha", "references", "note.md"), "# note\n")
	write(t, filepath.Join(pluginRoot, "catalog", "alpha", "scripts", "echo.sh"), "#!/bin/sh\nprintf '%s\\n' \"$1\"\n")
	write(t, filepath.Join(pluginRoot, "catalog", "alpha", "templates", "sample.txt"), "sample\n")
}

func makeRepo(t *testing.T) string {
	root := mkTmp(t)
	populatePlugin(t, filepath.Join(root, "plugins", "stuffbucket"))
	return root
}

func makePlugin(t *testing.T) string {
	root := mkTmp(t)
	populatePlugin(t, root)
	return root
}

func symlink(t *testing.T, target, link string) bool {
	t.Helper()
	if err := os.Symlink(target, link); err != nil {
		t.Logf("symlinks unavailable: %v", err)
		return false
	}
	return true
}

func resolve(t *testing.T, root string) *Layout {
	t.Helper()
	l, err := Resolve(&root)
	if err != nil {
		t.Fatalf("Resolve(%s): %v", root, err)
	}
	return l
}

func wantErr(t *testing.T, name string, err error, pattern string) {
	t.Helper()
	if err == nil {
		t.Errorf("%s: expected an error", name)
		return
	}
	if !regexp.MustCompile(pattern).MatchString(err.Error()) {
		t.Errorf("%s: error %q does not match %s", name, err.Error(), pattern)
	}
}

func str(s string) jsjson.Value { return jsjson.Str(s) }

const entry = "plugins/stuffbucket/catalog/alpha"

func TestLayoutDetection(t *testing.T) {
	repo := makeRepo(t)
	l := resolve(t, repo)
	pluginRoot := filepath.Join(repo, "plugins", "stuffbucket")
	checks := map[string][2]string{
		"repo kind":       {l.Kind, "repository"},
		"repo root":       {l.Root, repo},
		"repo pluginRoot": {l.PluginRoot, pluginRoot},
		"repo index":      {l.IndexPath, filepath.Join(pluginRoot, "router", "index.json")},
		"repo semantic":   {l.SemanticPath, filepath.Join(pluginRoot, "router", "semantic-index.json")},
		"repo manifest":   {l.PluginManifestPath, filepath.Join(pluginRoot, "plugin.json")},
	}
	unnormalized := filepath.Join(repo, "plugins") + "/.."
	checks["unnormalized root"] = [2]string{resolve(t, unnormalized).Root, repo}

	plugin := makePlugin(t)
	pl := resolve(t, plugin)
	checks["plugin kind"] = [2]string{pl.Kind, "plugin"}
	checks["plugin root"] = [2]string{pl.Root, plugin}
	checks["plugin pluginRoot"] = [2]string{pl.PluginRoot, plugin}
	checks["plugin index"] = [2]string{pl.IndexPath, filepath.Join(plugin, "router", "index.json")}
	checks["plugin semantic"] = [2]string{pl.SemanticPath, filepath.Join(plugin, "router", "semantic-index.json")}
	checks["plugin manifest"] = [2]string{pl.PluginManifestPath, filepath.Join(plugin, "plugin.json")}

	claudeOnly := makePlugin(t)
	os.Remove(filepath.Join(claudeOnly, "plugin.json"))
	checks["claude fallback"] = [2]string{resolve(t, claudeOnly).PluginManifestPath, filepath.Join(claudeOnly, ".claude-plugin", "plugin.json")}

	for name, c := range checks {
		if c[0] != c[1] {
			t.Errorf("%s: got %q, want %q", name, c[0], c[1])
		}
	}
}

func TestStartupErrors(t *testing.T) {
	_, err := Resolve(nil)
	wantErr(t, "undefined root", err, `(?i)root`)
	empty := ""
	_, err = Resolve(&empty)
	wantErr(t, "empty root", err, `(?i)root`)
	nul := "/tmp/a\x00b"
	_, err = Resolve(&nul)
	wantErr(t, "NUL root", err, `(?i)root`)
	missing := filepath.Join(mkTmp(t), "missing")
	_, err = Resolve(&missing)
	wantErr(t, "nonexistent root", err, `(?i)root`)
	bare := mkTmp(t)
	_, err = Resolve(&bare)
	wantErr(t, "neither layout", err, `(?i)neither|unrecognized|not a`)

	ambiguous := makeRepo(t)
	populatePlugin(t, ambiguous)
	_, err = Resolve(&ambiguous)
	wantErr(t, "both layouts", err, `(?i)ambiguous`)

	noManifest := makePlugin(t)
	os.Remove(filepath.Join(noManifest, "plugin.json"))
	os.Remove(filepath.Join(noManifest, ".claude-plugin", "plugin.json"))
	_, err = Resolve(&noManifest)
	wantErr(t, "missing manifests", err, `plugin\.json`)

	noIndex := makePlugin(t)
	os.Remove(filepath.Join(noIndex, "router", "index.json"))
	_, err = Resolve(&noIndex)
	wantErr(t, "missing index", err, `(?i)neither|unrecognized|not a`)
}

func TestMarkerContainment(t *testing.T) {
	outside := mkTmp(t)
	write(t, filepath.Join(outside, "elsewhere.json"), "{}")
	target := filepath.Join(outside, "elsewhere.json")

	for _, rel := range [][]string{
		{"router", "index.json"},
		{"router", "semantic-index.json"},
		{"plugin.json"},
	} {
		p := makePlugin(t)
		file := filepath.Join(append([]string{p}, rel...)...)
		os.Remove(file)
		if symlink(t, target, file) {
			_, err := Resolve(&p)
			wantErr(t, filepath.Join(rel...)+" symlinked outside", err, `(?i)outside`)
		}
	}

	claude := makePlugin(t)
	os.Remove(filepath.Join(claude, "plugin.json"))
	cm := filepath.Join(claude, ".claude-plugin", "plugin.json")
	os.Remove(cm)
	if symlink(t, target, cm) {
		_, err := Resolve(&claude)
		wantErr(t, "claude manifest symlinked outside", err, `(?i)outside`)
	}

	repo := makeRepo(t)
	rm := filepath.Join(repo, "plugins", "stuffbucket", "plugin.json")
	os.Remove(rm)
	write(t, filepath.Join(repo, "other.json"), "{}")
	if symlink(t, filepath.Join(repo, "other.json"), rm) {
		_, err := Resolve(&repo)
		wantErr(t, "repo manifest outside plugin dir", err, `(?i)outside`)
	}

	linked := makeRepo(t)
	via := filepath.Join(mkTmp(t), "via-link")
	if symlink(t, linked, via) {
		if got := resolve(t, via).Root; got != linked {
			t.Errorf("symlinked root not canonicalized: %s", got)
		}
	}
}

func TestValidEntries(t *testing.T) {
	repo := makeRepo(t)
	l := resolve(t, repo)
	got, err := l.SkillManifest(str(entry))
	if err != nil || got != filepath.Join(repo, "plugins", "stuffbucket", "catalog", "alpha", "SKILL.md") {
		t.Errorf("repo manifest = %q, %v", got, err)
	}

	plugin := makePlugin(t)
	pl := resolve(t, plugin)
	got, err = pl.SkillManifest(str(entry))
	if err != nil || got != filepath.Join(plugin, "catalog", "alpha", "SKILL.md") {
		t.Errorf("plugin manifest = %q, %v", got, err)
	}
	_, err = pl.SkillManifest(str("plugins/stuffbucket/plugins/stuffbucket/catalog/alpha"))
	wantErr(t, "double prefix", err, `(?i)invalid skill path`)
	_, err = pl.SkillManifest(str("catalog/alpha"))
	wantErr(t, "stripped entry", err, `(?i)invalid skill path`)

	for _, res := range []string{"references/note.md", "scripts/echo.sh", "templates/sample.txt"} {
		got, err := pl.SkillResource(str(entry), res)
		if err != nil || got != filepath.Join(plugin, "catalog", "alpha", filepath.FromSlash(res)) {
			t.Errorf("resource %s = %q, %v", res, got, err)
		}
	}
}

func TestMalformedEntries(t *testing.T) {
	for _, kind := range []string{"repo", "plugin"} {
		var root string
		if kind == "repo" {
			root = makeRepo(t)
		} else {
			root = makePlugin(t)
		}
		l := resolve(t, root)
		write(t, filepath.Join(filepath.Dir(root), "SKILL.md"), "# escaped\n")
		cases := map[string]string{
			"absolute path":                   "/etc/passwd",
			"absolute path to existing skill": filepath.Join(root, "plugins", "stuffbucket", "catalog", "alpha"),
			"parent segment":                  "plugins/stuffbucket/catalog/../catalog/alpha",
			"trailing parent segment":         "plugins/stuffbucket/catalog/alpha/..",
			"escape through parents":          "plugins/stuffbucket/catalog/../../../..",
			"dot segment":                     "plugins/stuffbucket/catalog/./alpha",
			"empty segment":                   "plugins/stuffbucket/catalog//alpha",
			"trailing slash":                  "plugins/stuffbucket/catalog/alpha/",
			"leading slash":                   "/plugins/stuffbucket/catalog/alpha",
			"backslash separators":            `plugins\stuffbucket\catalog\alpha`,
			"backslash within name":           `plugins/stuffbucket/catalog/alpha\..`,
			"wrong prefix":                    "vendor/stuffbucket/catalog/alpha",
			"wrong plugin":                    "plugins/other/catalog/alpha",
			"legacy skills segment":           "plugins/stuffbucket/skills/alpha",
			"extra nesting":                   "plugins/stuffbucket/catalog/alpha/nested",
			"NUL byte":                        "plugins/stuffbucket/catalog/alpha\x00",
			"NUL byte mid-path":               "plugins/stuffbucket/catalog/al\x00pha",
			"empty string":                    "",
			"prefix only":                     "plugins/stuffbucket/catalog",
			"drive-like name":                 "plugins/stuffbucket/catalog/C:",
			"router scripts dir":              "plugins/stuffbucket/router/scripts",
		}
		for label, e := range cases {
			_, err := l.SkillManifest(str(e))
			wantErr(t, kind+": "+label, err, `(?i)invalid skill path`)
		}
		nonStrings := map[string]jsjson.Value{
			"undefined": {},
			"null":      jsjson.NullV(),
			"number":    jsjson.Num(42),
			"object":    jsjson.Obj(),
			"array":     jsjson.Arr(str(entry)),
		}
		for label, v := range nonStrings {
			_, err := l.SkillManifest(v)
			wantErr(t, kind+": non-string "+label, err, `(?i)invalid skill path`)
		}
	}
}

func TestMalformedResources(t *testing.T) {
	l := resolve(t, makePlugin(t))
	for label, res := range map[string]string{
		"absolute":         "/etc/passwd",
		"parent traversal": "scripts/../SKILL.md",
		"dot segment":      "references/./note.md",
		"backslash":        `references\note.md`,
		"undeclared root":  "SKILL.md",
		"missing file":     "references/missing.md",
	} {
		_, err := l.SkillResource(str(entry), res)
		wantErr(t, "resource: "+label, err, `(?i)invalid skill path|not found`)
	}
}

func TestSymlinkContainment(t *testing.T) {
	outside := mkTmp(t)
	write(t, filepath.Join(outside, "SKILL.md"), "# secret\n")
	for _, kind := range []string{"repo", "plugin"} {
		var root, skills string
		if kind == "repo" {
			root = makeRepo(t)
			skills = filepath.Join(root, "plugins", "stuffbucket", "catalog")
		} else {
			root = makePlugin(t)
			skills = filepath.Join(root, "catalog")
		}
		l := resolve(t, root)
		manifest := func(name string) error {
			_, err := l.SkillManifest(str("plugins/stuffbucket/catalog/" + name))
			return err
		}

		if symlink(t, outside, filepath.Join(skills, "linked-out")) {
			wantErr(t, kind+": skill dir symlinked outside", manifest("linked-out"), `(?i)symlink|outside`)
		}
		if symlink(t, filepath.Join(skills, "alpha"), filepath.Join(skills, "linked-in")) {
			wantErr(t, kind+": skill dir symlinked inside", manifest("linked-in"), `(?i)symlink`)
		}
		os.Mkdir(filepath.Join(skills, "evil"), 0o755)
		if symlink(t, filepath.Join(outside, "SKILL.md"), filepath.Join(skills, "evil", "SKILL.md")) {
			wantErr(t, kind+": SKILL.md symlinked outside", manifest("evil"), `(?i)outside`)
		}
		os.Mkdir(filepath.Join(skills, "sneaky"), 0o755)
		write(t, filepath.Join(root, "README.md"), "# readme\n")
		if symlink(t, filepath.Join(root, "README.md"), filepath.Join(skills, "sneaky", "SKILL.md")) {
			wantErr(t, kind+": SKILL.md symlinked to root file", manifest("sneaky"), `(?i)outside`)
		}
		os.Mkdir(filepath.Join(skills, "dangling"), 0o755)
		if symlink(t, filepath.Join(root, "nope"), filepath.Join(skills, "dangling", "SKILL.md")) {
			wantErr(t, kind+": dangling SKILL.md", manifest("dangling"), `(?i)not found|SKILL\.md`)
		}
		if symlink(t, filepath.Join(outside, "SKILL.md"), filepath.Join(skills, "alpha", "references", "linked.md")) {
			_, err := l.SkillResource(str(entry), "references/linked.md")
			wantErr(t, kind+": resource symlinked outside", err, `(?i)symlink`)
		}
		os.Mkdir(filepath.Join(skills, "empty"), 0o755)
		wantErr(t, kind+": missing SKILL.md", manifest("empty"), `(?i)not found`)
		wantErr(t, kind+": missing skill dir", manifest("ghost"), `(?i)not found`)
		os.MkdirAll(filepath.Join(skills, "dirmanifest", "SKILL.md"), 0o755)
		wantErr(t, kind+": SKILL.md is a directory", manifest("dirmanifest"), `(?i)not a file|not found`)

		if err := manifest("alpha"); err != nil {
			t.Errorf("%s: valid skill broken by hostile siblings: %v", kind, err)
		}
	}
}

func TestRouterSymlinkedOutside(t *testing.T) {
	outside := mkTmp(t)
	write(t, filepath.Join(outside, "index.json"), "{}")
	plugin := makePlugin(t)
	router := filepath.Join(plugin, "router")
	os.RemoveAll(router)
	if symlink(t, outside, router) {
		l, err := Resolve(&plugin)
		if err == nil {
			_, err = l.SkillManifest(str(entry))
		}
		wantErr(t, "router symlinked outside", err, `(?i)outside`)
	}
}

func TestCatalogSwappedOutside(t *testing.T) {
	for _, kind := range []string{"repo", "plugin"} {
		var root, pluginRoot string
		if kind == "repo" {
			root = makeRepo(t)
			pluginRoot = filepath.Join(root, "plugins", "stuffbucket")
		} else {
			root = makePlugin(t)
			pluginRoot = root
		}
		l := resolve(t, root)
		catalog := filepath.Join(pluginRoot, "catalog")
		if got, err := l.SkillManifest(str(entry)); err != nil || got != filepath.Join(catalog, "alpha", "SKILL.md") {
			t.Fatalf("%s: before swap: %q %v", kind, got, err)
		}
		outside := mkTmp(t)
		write(t, filepath.Join(outside, "alpha", "SKILL.md"), "# outside alpha\n")
		if err := os.Rename(catalog, filepath.Join(pluginRoot, "catalog-moved")); err != nil {
			t.Fatal(err)
		}
		if symlink(t, outside, catalog) {
			_, err := l.SkillManifest(str(entry))
			wantErr(t, kind+": catalog symlinked outside", err, `(?i)skill catalog resolves outside`)
		}
	}
}
