package router

import (
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"

	"github.com/stuffbucket/skills/server/internal/jsjson"
	"github.com/stuffbucket/skills/server/internal/jsstr"
	"github.com/stuffbucket/skills/server/internal/layout"
	"github.com/stuffbucket/skills/server/internal/search"
)

// Block is one MCP content block: text, or an embedded blob resource.
type Block struct {
	Text       string
	IsResource bool
	URI        string
	Blob       []byte
	MIMEType   string
}

type Result struct {
	Content []Block
	IsError bool
}

func textResult(text string) Result { return Result{Content: []Block{{Text: text}}} }

func errorResult(text string) Result {
	return Result{Content: []Block{{Text: text}}, IsError: true}
}

// Router holds the startup state of the JS server: the resolved layout,
// the plugin version, and the namespace configuration. The index is
// re-read on every call; the semantic index is cached after the first
// successful load, as the JS server does.
type Router struct {
	Layout     *layout.Layout
	Version    string
	Namespaces *NamespaceConfig

	mu       sync.Mutex
	semantic *search.SemanticIndex
}

// New resolves everything the JS server resolves before it starts reading
// requests, returning the message it would print on startup failure.
func New(rootArg *string, namespaceEnv *string) (*Router, error) {
	l, err := layout.Resolve(rootArg)
	if err != nil {
		return nil, err
	}
	version, err := readPluginVersion(l.PluginManifestPath)
	if err != nil {
		return nil, err
	}
	idx, err := loadIndex(l.IndexPath)
	if err != nil {
		return nil, err
	}
	cfg, err := ResolveNamespaces(idx, namespaceEnv)
	if err != nil {
		return nil, err
	}
	return &Router{Layout: l, Version: version, Namespaces: cfg}, nil
}

func readPluginVersion(path string) (string, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return "", nodeFSError(err, "open", path)
	}
	v, err := jsjson.Parse(data)
	if err != nil {
		return "", err
	}
	version := v.Get("version")
	if version.Kind != jsjson.String || version.S == "" {
		return "", fmt.Errorf("Plugin manifest has no version")
	}
	return version.S, nil
}

// Tools returns the published tool definitions.
func (r *Router) Tools() []ToolDef { return BuildTools(r.Namespaces) }

func (r *Router) semanticIndex() *search.SemanticIndex {
	if r.semantic != nil {
		return r.semantic
	}
	data, err := os.ReadFile(r.Layout.SemanticPath)
	if err != nil {
		return nil
	}
	v, err := jsjson.Parse(data)
	if err != nil {
		return nil
	}
	r.semantic = search.NewSemanticIndex(v)
	return r.semantic
}

// searchSkills is searchSkills(query, candidates) from mcp-server.js.
func (r *Router) searchSkills(query string, candidates []*Skill) ([]*Skill, error) {
	items := make([]search.Item, len(candidates))
	for i, s := range candidates {
		items[i] = search.Item{ID: s.Name, Name: s.NameV, Tags: s.Tags, Description: s.Description}
	}
	ranked, err := search.NewSearcher(items).Blended(query, r.semanticIndex())
	if err != nil {
		return nil, err
	}
	out := make([]*Skill, len(ranked))
	for i, ref := range ranked {
		out[i] = candidates[ref]
	}
	return out, nil
}

// ProtocolError is a failure the JS server surfaced as a JSON-RPC
// parse error (-32700) because an exception escaped its handler.
type ProtocolError struct{ Message string }

func (e *ProtocolError) Error() string { return e.Message }

// Call dispatches tools/call. args is the decoded `arguments` value.
func (r *Router) Call(name string, args jsjson.Value) (Result, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if args.Kind != jsjson.Object {
		args = jsjson.Obj()
	}
	switch name {
	case "list_skills":
		return r.listSkills(args)
	case "get_skill":
		return r.getSkill(args)
	}
	return errorResult("Unknown tool: " + name), nil
}

func (r *Router) index() (*Index, error) {
	idx, err := loadIndex(r.Layout.IndexPath)
	if err != nil {
		return nil, &ProtocolError{Message: "Parse error: " + err.Error()}
	}
	return idx, nil
}

func namespaceError(message string, inventory []Namespace, label string) Result {
	choices := make([]string, len(inventory))
	for i, ns := range inventory {
		choices[i] = fmt.Sprintf("%s (%d) — %s", ns.ID, ns.Count, ns.Description.ToString())
	}
	joined := strings.Join(choices, "; ")
	if joined == "" {
		joined = "none"
	}
	return errorResult(fmt.Sprintf("%s %s: %s.", message, label, joined))
}

type selection struct {
	skills []*Skill
}

func (r *Router) enabledSkills(idx *Index) []*Skill {
	var out []*Skill
	for _, s := range idx.Skills {
		if r.Namespaces.Enabled(s.Namespace) {
			out = append(out, s)
		}
	}
	return out
}

// selectNamespaces returns the candidate skills, or an error result.
func (r *Router) selectNamespaces(idx *Index, raw jsjson.Value) (*selection, *Result) {
	cfg := r.Namespaces
	enabled := r.enabledSkills(idx)
	if !raw.IsDefined() {
		return &selection{skills: enabled}, nil
	}

	var values []string
	switch raw.Kind {
	case jsjson.Array:
		for _, v := range raw.A {
			if v.Kind != jsjson.String {
				res := namespaceError("namespaces must be an array of strings.", cfg.EnabledInventory, "Enabled namespaces")
				return nil, &res
			}
			values = append(values, v.S)
		}
	case jsjson.String:
		values = splitList(raw.S)
	default:
		res := namespaceError("namespaces must be an array of strings.", cfg.EnabledInventory, "Enabled namespaces")
		return nil, &res
	}

	var selected []string
	seen := map[string]bool{}
	for _, v := range values {
		n := jsstr.Lower(jsstr.Trim(v))
		if n != "" && !seen[n] {
			seen[n] = true
			selected = append(selected, n)
		}
	}
	if len(selected) == 0 {
		return &selection{skills: enabled}, nil
	}

	known := map[string]bool{}
	for _, ns := range cfg.Inventory {
		known[ns.ID] = true
	}
	var unknown, disabled []string
	for _, ns := range selected {
		if !known[ns] {
			unknown = append(unknown, ns)
		}
	}
	if len(unknown) > 0 {
		res := namespaceError(fmt.Sprintf("Unknown namespace%s: %s.", plural(len(unknown)), strings.Join(unknown, ", ")),
			cfg.Inventory, "Valid namespaces")
		return nil, &res
	}
	for _, ns := range selected {
		if !cfg.Enabled(ns) {
			disabled = append(disabled, ns)
		}
	}
	if len(disabled) > 0 {
		res := namespaceError(fmt.Sprintf("Namespace%s disabled by %s: %s.", plural(len(disabled)), NamespaceEnv, strings.Join(disabled, ", ")),
			cfg.EnabledInventory, "Enabled namespaces")
		return nil, &res
	}
	var out []*Skill
	for _, s := range enabled {
		if seen[s.Namespace] {
			out = append(out, s)
		}
	}
	return &selection{skills: out}, nil
}

// asciiAlnumTokens is s.toLowerCase().match(/[a-z0-9]+/g).
func asciiAlnumTokens(s string) []string {
	lower := jsstr.Lower(s)
	var out []string
	start := -1
	for i := 0; i <= len(lower); i++ {
		alnum := i < len(lower) && ((lower[i] >= 'a' && lower[i] <= 'z') || (lower[i] >= '0' && lower[i] <= '9'))
		if alnum && start < 0 {
			start = i
		} else if !alnum && start >= 0 {
			out = append(out, lower[start:i])
			start = -1
		}
	}
	return out
}

func contains(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}

func explicitlyNamesSkill(query string, s *Skill) bool {
	queryTokens := asciiAlnumTokens(query)
	skillTokens := strings.Split(s.Name, "-")
	if strings.HasSuffix(s.Name, "-mode") {
		return contains(queryTokens, skillTokens[0])
	}
	for _, t := range skillTokens {
		if !contains(queryTokens, t) {
			return false
		}
	}
	return true
}

// idKey makes skill.id usable as a Set member with === semantics.
func idKey(v jsjson.Value) string {
	switch v.Kind {
	case jsjson.String:
		return "s:" + v.S
	case jsjson.Undefined:
		return "u"
	case jsjson.Null:
		return "n"
	case jsjson.Number:
		return "d:" + jsjson.FormatNumber(v.N)
	case jsjson.Bool:
		return "b:" + v.ToString()
	}
	return fmt.Sprintf("o:%p", &v)
}

func (r *Router) listSkills(args jsjson.Value) (Result, error) {
	query := args.Get("query")
	if query.Kind != jsjson.Undefined && query.Kind != jsjson.String {
		return errorResult("query must be a string."), nil
	}
	idx, err := r.index()
	if err != nil {
		return Result{}, err
	}
	sel, errRes := r.selectNamespaces(idx, args.Get("namespaces"))
	if errRes != nil {
		return *errRes, nil
	}
	q := query.S
	hasQuery := q != ""

	var explicitMatches []*Skill
	isExplicitMatch := map[*Skill]bool{}
	if hasQuery {
		for _, s := range sel.skills {
			if s.Explicit && explicitlyNamesSkill(q, s) {
				explicitMatches = append(explicitMatches, s)
				isExplicitMatch[s] = true
			}
		}
	}
	candidates := sel.skills
	if hasQuery {
		candidates = nil
		for _, s := range sel.skills {
			if !s.Explicit || isExplicitMatch[s] {
				candidates = append(candidates, s)
			}
		}
	}
	ranked, err := r.searchSkills(q, candidates)
	if err != nil {
		return Result{}, &ProtocolError{Message: "Parse error: " + err.Error()}
	}
	explicitIDs := map[string]bool{}
	for _, s := range explicitMatches {
		explicitIDs[idKey(s.ID)] = true
	}
	skills := append([]*Skill{}, explicitMatches...)
	for _, s := range ranked {
		if !explicitIDs[idKey(s.ID)] {
			skills = append(skills, s)
		}
	}

	if !hasQuery {
		if len(skills) == 0 {
			return textResult(fmt.Sprintf("No Stuffbucket namespaces are enabled. Set %s to * or a namespace ID.", NamespaceEnv)), nil
		}
		return textResult(groupByFamily(skills)), nil
	}

	summaries := make([]jsjson.Value, len(skills))
	for i, s := range skills {
		summaries[i] = jsjson.Obj(
			jsjson.M("id", jsjson.Str(s.QualifiedID())),
			jsjson.M("name", s.NameV),
			jsjson.M("namespace", jsjson.Str(s.Namespace)),
			jsjson.M("description", s.Description),
			jsjson.M("tags", s.Tags),
		)
	}
	text, _ := jsjson.Stringify(jsjson.Arr(summaries...), "  ")
	return textResult(text), nil
}

func descriptionText(v jsjson.Value) string {
	if !v.Truthy() {
		return ""
	}
	return v.ToString()
}

type family struct {
	seg     string
	hasRoot bool
	members []*Skill
}

func groupByFamily(skills []*Skill) string {
	byName := map[string]bool{}
	for _, s := range skills {
		byName[s.Name] = true
	}
	var segOrder []string
	buckets := map[string][]*Skill{}
	for _, s := range skills {
		seg := strings.SplitN(s.Name, "-", 2)[0]
		if _, ok := buckets[seg]; !ok {
			segOrder = append(segOrder, seg)
		}
		buckets[seg] = append(buckets[seg], s)
	}

	var families []family
	claimed := map[string]bool{}
	for _, seg := range segOrder {
		members := buckets[seg]
		nonRoot := 0
		for _, m := range members {
			if m.Name != seg {
				nonRoot++
			}
		}
		root := byName[seg]
		if (root && nonRoot >= 2) || len(members) >= 3 {
			families = append(families, family{seg: seg, hasRoot: root, members: members})
			for _, m := range members {
				claimed[m.Name] = true
			}
		}
	}
	sort.SliceStable(families, func(i, j int) bool { return len(families[i].members) > len(families[j].members) })

	var other []*Skill
	for _, s := range skills {
		if !claimed[s.Name] {
			other = append(other, s)
		}
	}

	var lines []string
	for _, fam := range families {
		if fam.hasRoot {
			lines = append(lines, fmt.Sprintf("## %s (%d skills, including root)", fam.seg, len(fam.members)))
		} else {
			lines = append(lines, fmt.Sprintf("## %s (%d skills)", fam.seg, len(fam.members)))
		}
		sorted := append([]*Skill{}, fam.members...)
		sort.SliceStable(sorted, func(i, j int) bool {
			a, b := sorted[i], sorted[j]
			if a.Name == fam.seg {
				return b.Name != fam.seg
			}
			if b.Name == fam.seg {
				return false
			}
			return localeCompare(a.Name, b.Name) < 0
		})
		memberNames := map[string]bool{}
		for _, m := range sorted {
			memberNames[m.Name] = true
		}
		for _, m := range sorted {
			depth := 0
			if m.Name != fam.seg {
				depth = 1
				parts := strings.Split(m.Name, "-")
				for i := 2; i < len(parts); i++ {
					if memberNames[strings.Join(parts[:i], "-")] {
						depth++
					}
				}
			}
			lines = append(lines, fmt.Sprintf("%s- `%s` — %s", strings.Repeat("  ", depth), m.Name, jsstr.Truncate(descriptionText(m.Description), 140)))
		}
		lines = append(lines, "")
	}

	if len(other) > 0 {
		lines = append(lines, fmt.Sprintf("## Other (%d skills)", len(other)))
		sort.SliceStable(other, func(i, j int) bool { return localeCompare(other[i].Name, other[j].Name) < 0 })
		for _, s := range other {
			lines = append(lines, fmt.Sprintf("- `%s` — %s", s.Name, jsstr.Truncate(descriptionText(s.Description), 140)))
		}
		lines = append(lines, "")
	}
	return strings.Join(lines, "\n")
}

// relatedFooter is buildRelatedFooter: any failure yields no footer.
func (r *Router) relatedFooter(skill *Skill) string {
	query := jsstr.Trim(skill.Name + " " + descriptionText(skill.Description))
	if query == "" {
		return ""
	}
	idx, err := loadIndex(r.Layout.IndexPath)
	if err != nil {
		return ""
	}
	var candidates []*Skill
	for _, c := range idx.Skills {
		if c.Namespace == skill.Namespace && (skill.Explicit || !c.Explicit) {
			candidates = append(candidates, c)
		}
	}
	fam := strings.SplitN(skill.Name, "-", 2)[0]
	var familyCandidates []*Skill
	for _, c := range candidates {
		if c.Name == fam || strings.HasPrefix(c.Name, fam+"-") {
			familyCandidates = append(familyCandidates, c)
		}
	}
	if len(familyCandidates) > 1 {
		candidates = familyCandidates
	}
	ranked, err := r.searchSkills(query, candidates)
	if err != nil {
		return ""
	}
	var top []*Skill
	for _, c := range ranked {
		if jsjson.StrictEqual(c.ID, skill.ID) {
			continue
		}
		top = append(top, c)
		if len(top) == 5 {
			break
		}
	}
	if len(top) == 0 {
		return ""
	}
	lines := []string{"", "---", "", "## Related skills", ""}
	for _, s := range top {
		lines = append(lines, fmt.Sprintf("- `%s` — %s", s.Name, jsstr.Truncate(descriptionText(s.Description), 100)))
	}
	lines = append(lines, "")
	return "\n" + strings.Join(lines, "\n")
}

// fuzzyFindSkill returns the resolved skill (or nil) and the candidates.
func (r *Router) fuzzyFindSkill(skills []*Skill, name string) (*Skill, []*Skill, error) {
	q := jsstr.Trim(jsstr.Lower(name))
	for _, s := range skills {
		if s.ID.Kind == jsjson.String && s.ID.S == q {
			return s, []*Skill{s}, nil
		}
	}
	var exact []*Skill
	for _, s := range skills {
		if s.Name == q {
			exact = append(exact, s)
		}
	}
	if len(exact) == 1 {
		return exact[0], exact, nil
	}
	if len(exact) > 1 {
		return nil, exact, nil
	}
	var prefix []*Skill
	for _, s := range skills {
		if strings.HasPrefix(s.Name, q) || strings.HasPrefix(q, s.Name) {
			prefix = append(prefix, s)
		}
	}
	if len(prefix) == 1 {
		return prefix[0], prefix, nil
	}
	results, err := r.searchSkills(q, skills)
	if err != nil {
		return nil, nil, err
	}
	if len(results) > 0 {
		if len(results) == 1 {
			return results[0], results, nil
		}
		if strings.Contains(results[0].Name, q) || strings.Contains(q, results[0].Name) {
			return results[0], results, nil
		}
		return nil, results, nil
	}
	return nil, nil, nil
}

func validateResourceParams(args jsjson.Value) string {
	resource := args.Get("resource")
	execute := args.Get("execute")
	scriptArgs := args.Get("scriptArgs")
	if resource.Kind != jsjson.Undefined && (resource.Kind != jsjson.String || jsstr.Trim(resource.S) == "") {
		return "resource must be a non-empty string."
	}
	if execute.Kind != jsjson.Undefined && execute.Kind != jsjson.Bool {
		return "execute must be a boolean."
	}
	if execute.Truthy() && resource.Kind == jsjson.Undefined {
		return "execute requires a scripts/ resource."
	}
	if scriptArgs.Kind != jsjson.Undefined {
		if !execute.Truthy() {
			return "scriptArgs requires execute: true."
		}
		bad := scriptArgs.Kind != jsjson.Array || len(scriptArgs.A) > 32
		if !bad {
			for _, a := range scriptArgs.A {
				if a.Kind != jsjson.String || jsstr.Len(a.S) > 4096 || strings.ContainsRune(a.S, 0) {
					bad = true
					break
				}
			}
		}
		if bad {
			return "scriptArgs must be an array of at most 32 strings, each at most 4096 characters and without NUL bytes."
		}
	}
	return ""
}

func (r *Router) getSkill(args jsjson.Value) (Result, error) {
	nameArg := args.Get("name")
	if nameArg.Kind != jsjson.String || jsstr.Trim(nameArg.S) == "" {
		return errorResult("Error: name parameter is required."), nil
	}
	if msg := validateResourceParams(args); msg != "" {
		return errorResult(msg), nil
	}

	idx, err := r.index()
	if err != nil {
		return Result{}, err
	}
	requestedName := jsstr.Lower(jsstr.Trim(nameArg.S))
	nsArg := args.Get("namespace")
	if nsArg.Kind != jsjson.Undefined && (nsArg.Kind != jsjson.String || jsstr.Trim(nsArg.S) == "") {
		return errorResult("namespace must be a non-empty string."), nil
	}
	requestedNamespace := ""
	if nsArg.Kind == jsjson.String {
		requestedNamespace = jsstr.Lower(jsstr.Trim(nsArg.S))
	}

	if strings.Contains(requestedName, "/") {
		parts := strings.Split(requestedName, "/")
		if len(parts) != 2 || parts[0] == "" || parts[1] == "" {
			return errorResult("Qualified skill names must use namespace/name."), nil
		}
		if requestedNamespace != "" && requestedNamespace != parts[0] {
			return errorResult("Conflicting namespaces: \"" + requestedNamespace + "\" and \"" + parts[0] + "\"."), nil
		}
		requestedNamespace, requestedName = parts[0], parts[1]
	}

	if len(r.Namespaces.EnabledIDs) == 0 {
		return errorResult(fmt.Sprintf("No Stuffbucket namespaces are enabled. Set %s to * or a namespace ID.", NamespaceEnv)), nil
	}

	if requestedNamespace == "" {
		for _, s := range idx.Skills {
			if s.Name == requestedName {
				if !r.Namespaces.Enabled(s.Namespace) {
					return namespaceError(fmt.Sprintf("Namespace disabled by %s: %s.", NamespaceEnv, s.Namespace),
						r.Namespaces.EnabledInventory, "Enabled namespaces"), nil
				}
				break
			}
		}
	}

	nsSel := jsjson.Value{}
	if requestedNamespace != "" {
		nsSel = jsjson.Arr(jsjson.Str(requestedNamespace))
	}
	sel, errRes := r.selectNamespaces(idx, nsSel)
	if errRes != nil {
		return *errRes, nil
	}
	exact, matches, err := r.fuzzyFindSkill(sel.skills, requestedName)
	if err != nil {
		return Result{}, &ProtocolError{Message: "Parse error: " + err.Error()}
	}

	if exact != nil {
		normalizedInput := jsstr.Trim(jsstr.Lower(nameArg.S))
		exactID := exact.QualifiedID()
		resolved := ""
		if normalizedInput != exact.Name && normalizedInput != exactID {
			resolved = "Resolved \"" + nameArg.S + "\" → " + exactID + "\n\n"
		}
		if resource := args.Get("resource"); resource.Kind != jsjson.Undefined {
			return r.loadResource(exact, jsstr.Trim(resource.S), args, resolved), nil
		}

		manifest, err := r.Layout.SkillManifest(exact.Path)
		var content []byte
		if err == nil {
			content, err = os.ReadFile(manifest)
			if err != nil {
				err = nodeFSError(err, "open", manifest)
			}
		}
		if err != nil {
			return errorResult(fmt.Sprintf("Cannot load skill \"%s\": %s", exact.Name, err.Error())), nil
		}
		return textResult(resolved + jsstr.DecodeUTF8Lossy(content) + r.relatedFooter(exact)), nil
	}

	if len(matches) > 0 {
		var lines []string
		for i, s := range matches {
			if i == 3 {
				break
			}
			lines = append(lines, fmt.Sprintf("  %s: %s", s.QualifiedID(), s.Description.ToString()))
		}
		return errorResult(fmt.Sprintf("No exact match for \"%s\". Did you mean:\n%s\n\nCall get_skill with one of these names.",
			nameArg.S, strings.Join(lines, "\n"))), nil
	}

	ids := make([]string, len(sel.skills))
	for i, s := range sel.skills {
		ids[i] = s.QualifiedID()
	}
	return errorResult(fmt.Sprintf("Skill \"%s\" not found. Available: %s", nameArg.S, strings.Join(ids, ", "))), nil
}

func (r *Router) loadResource(skill *Skill, resourceName string, args jsjson.Value, resolved string) Result {
	execute := args.Get("execute").Truthy()
	verb := "load"
	if execute {
		verb = "execute"
	}
	fail := func(err error) Result {
		return errorResult(fmt.Sprintf("Cannot %s resource \"%s\" from skill \"%s\": %s", verb, resourceName, skill.Name, err.Error()))
	}
	resourcePath, err := r.Layout.SkillResource(skill.Path, resourceName)
	if err != nil {
		return fail(err)
	}
	if execute {
		res, err := r.executeScript(skill, resourceName, resourcePath, args.Get("scriptArgs"))
		if err != nil {
			return fail(err)
		}
		return res
	}
	data, err := readSkillResource(resourcePath)
	if err != nil {
		return fail(err)
	}
	if data.isText {
		return textResult(resolved + data.text)
	}
	var content []Block
	if resolved != "" {
		content = append(content, Block{Text: jsstr.TrimEnd(resolved)})
	}
	content = append(content, Block{
		IsResource: true,
		URI:        skillResourceURI(skill, resourceName),
		Blob:       data.blob,
		MIMEType:   data.mimeType,
	})
	return Result{Content: content}
}

func (r *Router) executeScript(skill *Skill, resourceName, resourcePath string, scriptArgs jsjson.Value) (Result, error) {
	if !strings.HasPrefix(resourceName, "scripts/") {
		return Result{}, fmt.Errorf("Only resources under scripts/ can be executed")
	}
	inv, err := scriptCommand(resourcePath)
	if err != nil {
		return Result{}, err
	}
	manifest, err := r.Layout.SkillManifest(skill.Path)
	if err != nil {
		return Result{}, err
	}
	args := []string{resourcePath}
	for _, a := range scriptArgs.A {
		args = append(args, a.S)
	}
	res := spawnSync(inv, args, filepath.Dir(manifest))
	out := textResult(executionText(skill, resourceName, res))
	out.IsError = res.errorMsg != "" || res.status == nil || *res.status != 0
	return out, nil
}
