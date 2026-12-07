// Package layout is the path boundary for the skill-router runtime, ported
// from plugins/stuffbucket/router/scripts/runtime-paths.js.
//
// The server runs in one of two layouts, selected by an explicit root argument:
//
//	repository  <root>/plugins/stuffbucket/{plugin.json,router,catalog}
//	plugin      <root>/{plugin.json,router,catalog}
//
// Both may fall back to .claude-plugin/plugin.json. Index entries stay
// repository-relative (plugins/stuffbucket/catalog/<name>) in both layouts.
// Every resolved file is a real file below its skill directory: malformed
// entries are rejected before any filesystem join, and symlinks cannot
// escape containment.
package layout

import (
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/stuffbucket/skills/server/internal/jsjson"
)

type Layout struct {
	Kind               string
	Root               string
	PluginRoot         string
	IndexPath          string
	SemanticPath       string
	PluginManifestPath string
}

var skillName = regexp.MustCompile(`^[a-z0-9][a-z0-9-]*$`)

const sep = string(filepath.Separator)

func isBelow(parent, child string) bool {
	return child != parent && strings.HasPrefix(child, parent+sep)
}

func lexists(file string) bool {
	_, err := os.Lstat(file)
	return err == nil
}

// realpath is fs.realpathSync: an absolute path with every symlink resolved.
func realpath(file string) (string, error) {
	abs, err := filepath.Abs(file)
	if err != nil {
		return "", err
	}
	return filepath.EvalSymlinks(abs)
}

func canonical(file, label string) (string, error) {
	real, err := realpath(file)
	if err != nil {
		return "", errors.New(label + " not found")
	}
	return real, nil
}

func resolveMarker(file, boundary, label string) (string, error) {
	real, err := canonical(file, label)
	if err != nil {
		return "", err
	}
	if !isBelow(boundary, real) {
		return "", errors.New(label + " resolves outside the catalog root")
	}
	return real, nil
}

var manifestCandidates = []struct {
	parts []string
	label string
}{
	{[]string{"plugin.json"}, "plugin.json"},
	{[]string{".claude-plugin", "plugin.json"}, ".claude-plugin/plugin.json"},
}

func resolvePluginManifest(pluginRoot string) (string, error) {
	for _, c := range manifestCandidates {
		file := filepath.Join(append([]string{pluginRoot}, c.parts...)...)
		if lexists(file) {
			return resolveMarker(file, pluginRoot, c.label)
		}
	}
	return "", errors.New("Plugin manifest not found (expected plugin.json or .claude-plugin/plugin.json)")
}

// Resolve is resolveCatalogLayout. A nil rootArg means the argument is absent.
func Resolve(rootArg *string) (*Layout, error) {
	if rootArg == nil || *rootArg == "" || strings.ContainsRune(*rootArg, 0) {
		return nil, errors.New("A catalog root directory argument is required (repository or plugin root)")
	}
	root, err := realpath(*rootArg)
	if err != nil {
		return nil, errors.New("Catalog root does not exist or is not accessible")
	}
	if st, err := os.Stat(root); err != nil || !st.IsDir() {
		return nil, errors.New("Catalog root is not a directory")
	}

	repoPluginRoot := filepath.Join(root, "plugins", "stuffbucket")
	isRepo := lexists(filepath.Join(repoPluginRoot, "router", "index.json"))
	isPlugin := lexists(filepath.Join(root, "router", "index.json"))
	if isRepo && isPlugin {
		return nil, errors.New("Catalog root is ambiguous: it matches both the repository and plugin layouts")
	}
	if !isRepo && !isPlugin {
		return nil, errors.New("Catalog root matches neither the repository layout (plugins/stuffbucket/router/index.json) nor the plugin layout (router/index.json)")
	}

	kind, declared := "plugin", root
	if isRepo {
		kind, declared = "repository", repoPluginRoot
	}
	pluginRoot, err := canonical(declared, "Plugin root")
	if err != nil {
		return nil, err
	}
	if pluginRoot != root && !isBelow(root, pluginRoot) {
		return nil, errors.New("Plugin root resolves outside the catalog root")
	}

	routerDir := filepath.Join(pluginRoot, "router")
	indexPath, err := resolveMarker(filepath.Join(routerDir, "index.json"), pluginRoot, "index.json")
	if err != nil {
		return nil, err
	}
	semanticPath := filepath.Join(routerDir, "semantic-index.json")
	if lexists(semanticPath) {
		if semanticPath, err = resolveMarker(semanticPath, pluginRoot, "semantic-index.json"); err != nil {
			return nil, err
		}
	}
	manifest, err := resolvePluginManifest(pluginRoot)
	if err != nil {
		return nil, err
	}
	return &Layout{
		Kind:               kind,
		Root:               root,
		PluginRoot:         pluginRoot,
		IndexPath:          indexPath,
		SemanticPath:       semanticPath,
		PluginManifestPath: manifest,
	}, nil
}

func invalid(reason string) error {
	return errors.New("Invalid skill path: " + reason)
}

func hasDotSegment(segments []string) bool {
	for _, s := range segments {
		if s == "." || s == ".." {
			return true
		}
	}
	return false
}

func hasEmptySegment(segments []string) bool {
	for _, s := range segments {
		if s == "" {
			return true
		}
	}
	return false
}

// parseEntry validates `plugins/stuffbucket/catalog/<name>` without touching
// the filesystem and returns the skill name.
func parseEntry(entry jsjson.Value) (string, error) {
	if entry.Kind != jsjson.String || entry.S == "" {
		return "", invalid("expected a non-empty string")
	}
	s := entry.S
	if strings.ContainsRune(s, 0) {
		return "", invalid("contains a NUL byte")
	}
	if strings.Contains(s, `\`) {
		return "", invalid("contains a backslash")
	}
	if strings.HasPrefix(s, "/") {
		return "", invalid("must be relative")
	}
	segments := strings.Split(s, "/")
	if hasEmptySegment(segments) {
		return "", invalid("contains an empty segment")
	}
	if hasDotSegment(segments) {
		return "", invalid("contains a dot segment")
	}
	if len(segments) != 4 || segments[0] != "plugins" || segments[1] != "stuffbucket" || segments[2] != "catalog" {
		return "", invalid("expected plugins/stuffbucket/catalog/<name>")
	}
	if !skillName.MatchString(segments[3]) {
		return "", invalid("malformed skill name")
	}
	return segments[3], nil
}

func resolveSkillDirectory(l *Layout, entry jsjson.Value) (string, error) {
	name, err := parseEntry(entry)
	if err != nil {
		return "", err
	}
	label := entry.S
	catalogRoot, err := canonical(filepath.Join(l.PluginRoot, "catalog"), "Skill catalog")
	if err != nil {
		return "", err
	}
	if !isBelow(l.PluginRoot, catalogRoot) {
		return "", errors.New("Skill catalog resolves outside the plugin root")
	}
	declared := filepath.Join(catalogRoot, name)
	st, err := os.Lstat(declared)
	if err != nil {
		return "", errors.New("Skill directory not found for " + label)
	}
	if st.Mode()&os.ModeSymlink != 0 {
		return "", invalid("skill directory is a symlink")
	}
	if !st.IsDir() {
		return "", invalid("skill path is not a directory")
	}
	skillDir, err := canonical(declared, "Skill directory for "+label)
	if err != nil {
		return "", err
	}
	if !isBelow(catalogRoot, skillDir) {
		return "", errors.New("Skill directory resolves outside the skill catalog")
	}
	return skillDir, nil
}

// SkillDir returns the canonical skill directory for an index entry.
func (l *Layout) SkillDir(entry jsjson.Value) (string, error) {
	manifest, err := l.SkillManifest(entry)
	if err != nil {
		return "", err
	}
	return filepath.Dir(manifest), nil
}

// SkillManifest is resolveSkillManifestPath.
func (l *Layout) SkillManifest(entry jsjson.Value) (string, error) {
	skillDir, err := resolveSkillDirectory(l, entry)
	if err != nil {
		return "", err
	}
	manifest, err := canonical(filepath.Join(skillDir, "SKILL.md"), "SKILL.md for "+entry.S)
	if err != nil {
		return "", err
	}
	if !isBelow(skillDir, manifest) {
		return "", errors.New("SKILL.md resolves outside the skill directory")
	}
	if st, err := os.Stat(manifest); err != nil || !st.Mode().IsRegular() {
		return "", errors.New("SKILL.md is not a file")
	}
	return manifest, nil
}

var resourceRoots = map[string]bool{"assets": true, "references": true, "scripts": true, "templates": true}

func parseResourcePath(p string) ([]string, error) {
	if p == "" {
		return nil, invalid("resource path must be a non-empty string")
	}
	if strings.ContainsRune(p, 0) {
		return nil, invalid("resource path contains a NUL byte")
	}
	if strings.Contains(p, `\`) {
		return nil, invalid("resource path contains a backslash")
	}
	if strings.HasPrefix(p, "/") {
		return nil, invalid("resource path must be relative")
	}
	segments := strings.Split(p, "/")
	if len(segments) < 2 || !resourceRoots[segments[0]] {
		return nil, invalid("resource path must start with assets/, references/, scripts/, or templates/")
	}
	if hasEmptySegment(segments) {
		return nil, invalid("resource path contains an empty segment")
	}
	if hasDotSegment(segments) {
		return nil, invalid("resource path contains a dot segment")
	}
	return segments, nil
}

// SkillResource is resolveSkillResourcePath.
func (l *Layout) SkillResource(entry jsjson.Value, resource string) (string, error) {
	skillDir, err := resolveSkillDirectory(l, entry)
	if err != nil {
		return "", err
	}
	segments, err := parseResourcePath(resource)
	if err != nil {
		return "", err
	}
	current := skillDir
	for i, seg := range segments {
		current = filepath.Join(current, seg)
		st, err := os.Lstat(current)
		if err != nil {
			return "", errors.New("Skill resource not found: " + resource)
		}
		if st.Mode()&os.ModeSymlink != 0 {
			return "", invalid("skill resource contains a symlink")
		}
		if i < len(segments)-1 && !st.IsDir() {
			return "", invalid("skill resource parent is not a directory")
		}
		if i == len(segments)-1 && !st.Mode().IsRegular() {
			return "", invalid("skill resource is not a file")
		}
	}
	real, err := canonical(current, "Skill resource "+resource)
	if err != nil {
		return "", err
	}
	if !isBelow(skillDir, real) {
		return "", errors.New("Skill resource resolves outside the skill directory")
	}
	return real, nil
}
