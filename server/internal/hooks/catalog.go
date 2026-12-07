// Package hooks implements the host hook events: the session-start routing
// policy, and the session-scoped modes (for example Poteto and Noodle) that
// keep a mode skill's playbooks in use while the mode is on.
package hooks

import (
	"encoding/json"
	"errors"
	"os"
	"strings"

	"github.com/stuffbucket/skills/server/internal/jsjson"
	"github.com/stuffbucket/skills/server/internal/layout"
)

// Mode is one entry of the index's `modes` list, which build-index.js derives
// from a mode skill's `metadata.mode` and `metadata.mode-contract`.
type Mode struct {
	ID        string   `json:"id"`
	Skill     string   `json:"skill"`
	Path      string   `json:"path"`
	Contract  string   `json:"contract"`
	Playbooks []string `json:"playbooks"`
}

// SkillName is the mode skill's name without its namespace.
func (m *Mode) SkillName() string {
	return m.Skill[strings.LastIndex(m.Skill, "/")+1:]
}

// Title is the mode's display name, e.g. "Poteto".
func (m *Mode) Title() string {
	return strings.ToUpper(m.ID[:1]) + m.ID[1:]
}

func (m *Mode) hasPlaybook(name string) bool {
	for _, p := range m.Playbooks {
		if p == name {
			return true
		}
	}
	return false
}

// Catalog is the installed catalog as the hooks see it.
type Catalog struct {
	layout *layout.Layout
	Modes  []Mode
}

// LoadCatalog reads the modes from the index under root, which is the
// repository root or an installed plugin root.
func LoadCatalog(root string) (*Catalog, error) {
	l, err := layout.Resolve(&root)
	if err != nil {
		return nil, err
	}
	data, err := os.ReadFile(l.IndexPath)
	if err != nil {
		return nil, err
	}
	var index struct {
		Modes []Mode `json:"modes"`
	}
	if err := json.Unmarshal(data, &index); err != nil {
		return nil, err
	}
	for _, m := range index.Modes {
		if m.ID == "" || m.Skill == "" || m.Path == "" {
			return nil, errors.New("index.json has an incomplete mode entry")
		}
	}
	return &Catalog{layout: l, Modes: index.Modes}, nil
}

// Find returns the mode with the given id, or nil.
func (c *Catalog) Find(id string) *Mode {
	for i := range c.Modes {
		if c.Modes[i].ID == id {
			return &c.Modes[i]
		}
	}
	return nil
}

// IDs lists the mode ids in index order.
func (c *Catalog) IDs() []string {
	ids := make([]string, len(c.Modes))
	for i, m := range c.Modes {
		ids[i] = m.ID
	}
	return ids
}

// Body returns the mode skill's SKILL.md without its frontmatter.
func (c *Catalog) Body(m *Mode) (string, error) {
	manifest, err := c.layout.SkillManifest(jsjson.Str(m.Path))
	if err != nil {
		return "", err
	}
	data, err := os.ReadFile(manifest)
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(stripFrontmatter(strings.ReplaceAll(string(data), "\r\n", "\n"))), nil
}

// ContractSection returns the mode skill's `## <contract>` section, heading
// included, up to the next second-level heading.
func (c *Catalog) ContractSection(m *Mode) (string, error) {
	body, err := c.Body(m)
	if err != nil {
		return "", err
	}
	lines := strings.Split(body, "\n")
	start := -1
	for i, line := range lines {
		if strings.HasPrefix(line, "## ") {
			if start >= 0 {
				return strings.TrimSpace(strings.Join(lines[start:i], "\n")), nil
			}
			if strings.TrimSpace(line[3:]) == m.Contract {
				start = i
			}
		}
	}
	if start < 0 {
		return "", errors.New("mode skill has no \"## " + m.Contract + "\" section")
	}
	return strings.TrimSpace(strings.Join(lines[start:], "\n")), nil
}

func stripFrontmatter(text string) string {
	if !strings.HasPrefix(text, "---\n") {
		return text
	}
	end := strings.Index(text[4:], "\n---")
	if end < 0 {
		return text
	}
	rest := text[4+end+4:]
	return strings.TrimPrefix(rest, "\n")
}
