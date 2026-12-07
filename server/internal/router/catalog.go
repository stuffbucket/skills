package router

import (
	"fmt"
	"os"
	"strings"
	"unicode"

	"github.com/stuffbucket/skills/server/internal/jsjson"
	"github.com/stuffbucket/skills/server/internal/jsstr"
)

// NamespaceEnv is the only environment variable the server reads.
const NamespaceEnv = "STUFFBUCKET_NAMESPACES"

// Skill is one index entry with the fields the router reads, kept as
// JavaScript values so output and coercions match the JS server.
type Skill struct {
	Name        string
	NameV       jsjson.Value
	ID          jsjson.Value
	Namespace   string // skill.namespace || "general"
	Description jsjson.Value
	Tags        jsjson.Value
	Path        jsjson.Value
	Explicit    bool // skill.routing === "explicit"
}

// QualifiedID is `skill.id || `${namespace}/${name}“.
func (s *Skill) QualifiedID() string {
	if s.ID.Truthy() {
		return s.ID.ToString()
	}
	return s.Namespace + "/" + s.Name
}

func namespaceOf(v jsjson.Value) string {
	if v.Truthy() {
		return v.ToString()
	}
	return "general"
}

func skillFrom(v jsjson.Value) *Skill {
	name := v.Get("name")
	return &Skill{
		Name:        name.ToString(),
		NameV:       name,
		ID:          v.Get("id"),
		Namespace:   namespaceOf(v.Get("namespace")),
		Description: v.Get("description"),
		Tags:        v.Get("tags"),
		Path:        v.Get("path"),
		Explicit:    jsjson.StrictEqual(v.Get("routing"), jsjson.Str("explicit")),
	}
}

type Index struct {
	Skills     []*Skill
	Namespaces jsjson.Value
}

func loadIndex(path string) (*Index, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	v, err := jsjson.Parse(data)
	if err != nil {
		return nil, err
	}
	idx := &Index{Namespaces: v.Get("namespaces")}
	skills := v.Get("skills")
	for _, s := range skills.A {
		idx.Skills = append(idx.Skills, skillFrom(s))
	}
	return idx, nil
}

type Namespace struct {
	ID          string
	Description jsjson.Value
	Count       int
}

// NamespaceConfig is the startup-time STUFFBUCKET_NAMESPACES resolution.
type NamespaceConfig struct {
	Inventory        []Namespace
	EnabledIDs       []string // insertion-ordered Set
	enabled          map[string]bool
	EnabledInventory []Namespace
}

func (c *NamespaceConfig) Enabled(id string) bool { return c.enabled[id] }

func namespaceInventory(idx *Index) []Namespace {
	counts := map[string]int{}
	for _, s := range idx.Skills {
		counts[s.Namespace]++
	}
	defs := idx.Namespaces
	if defs.Kind != jsjson.Array {
		defs = jsjson.Arr(jsjson.Obj(
			jsjson.M("id", jsjson.Str("general")),
			jsjson.M("description", jsjson.Str("General skills")),
		))
	}
	var out []Namespace
	for _, d := range defs.A {
		id := d.Get("id")
		if id.Kind != jsjson.String {
			continue
		}
		if n := counts[id.S]; n > 0 {
			out = append(out, Namespace{ID: id.S, Description: d.Get("description"), Count: n})
		}
	}
	return out
}

// splitList is s.split(/[\s,]+/).
func splitList(s string) []string {
	return strings.FieldsFunc(s, func(r rune) bool { return r == ',' || jsstr.IsSpace(r) })
}

func plural(n int) string {
	if n == 1 {
		return ""
	}
	return "s"
}

// ResolveNamespaces is resolveNamespaceConfiguration. raw is nil when the
// variable is unset.
func ResolveNamespaces(idx *Index, raw *string) (*NamespaceConfig, error) {
	inventory := namespaceInventory(idx)
	var known []string
	knownSet := map[string]bool{}
	for _, ns := range inventory {
		if !knownSet[ns.ID] {
			knownSet[ns.ID] = true
			known = append(known, ns.ID)
		}
	}
	normalized := ""
	if raw != nil {
		normalized = jsstr.Lower(jsstr.Trim(*raw))
	}
	cfg := &NamespaceConfig{Inventory: inventory, enabled: map[string]bool{}}
	switch normalized {
	case "", "*", "all":
		cfg.EnabledIDs = append([]string{}, known...)
	case "none":
		cfg.EnabledIDs = []string{}
	default:
		seen := map[string]bool{}
		for _, id := range splitList(normalized) {
			if !seen[id] {
				seen[id] = true
				cfg.EnabledIDs = append(cfg.EnabledIDs, id)
			}
		}
		var unknown []string
		for _, id := range cfg.EnabledIDs {
			if !knownSet[id] {
				unknown = append(unknown, id)
			}
		}
		if len(unknown) > 0 {
			return nil, fmt.Errorf("%s contains unknown namespace%s: %s. Valid namespaces: %s",
				NamespaceEnv, plural(len(unknown)), strings.Join(unknown, ", "), strings.Join(known, ", "))
		}
	}
	for _, id := range cfg.EnabledIDs {
		cfg.enabled[id] = true
	}
	for _, ns := range inventory {
		if cfg.enabled[ns.ID] {
			cfg.EnabledInventory = append(cfg.EnabledInventory, ns)
		}
	}
	return cfg, nil
}

// localeCompare orders strings like String.prototype.localeCompare under
// ICU root collation for printable ASCII (punctuation, then digits, then
// letters with lowercase before uppercase). Other strings fall back to
// code-point order; catalog names are always [a-z0-9-].
func localeCompare(a, b string) int {
	if !isPrintableASCII(a) || !isPrintableASCII(b) {
		return strings.Compare(a, b)
	}
	n := min(len(a), len(b))
	for i := 0; i < n; i++ {
		if d := collationPrimary[a[i]] - collationPrimary[b[i]]; d != 0 {
			return sign(d)
		}
	}
	if len(a) != len(b) {
		return sign(len(a) - len(b))
	}
	for i := 0; i < n; i++ {
		if d := upperRank(a[i]) - upperRank(b[i]); d != 0 {
			return sign(d)
		}
	}
	return 0
}

func sign(d int) int {
	switch {
	case d < 0:
		return -1
	case d > 0:
		return 1
	}
	return 0
}

func upperRank(c byte) int {
	if unicode.IsUpper(rune(c)) {
		return 1
	}
	return 0
}

func isPrintableASCII(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] < 0x20 || s[i] > 0x7e {
			return false
		}
	}
	return true
}

// collationOrder is printable ASCII sorted by ICU root primary weight
// (generated with Intl.Collator, sensitivity "base"); case pairs share a rank.
const collationOrder = " _-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$0123456789AaBbCcDdEeFfGgHhIiJjKkLlMmNnOoPpQqRrSsTtUuVvWwXxYyZz"

var collationPrimary = func() [128]int {
	var t [128]int
	rank := 0
	for i := 0; i < len(collationOrder); i++ {
		c := collationOrder[i]
		if i > 0 && !(c >= 'a' && c <= 'z' && collationOrder[i-1] == c-32) {
			rank++
		}
		t[c] = rank
	}
	return t
}()
