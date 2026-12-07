package search

import (
	"encoding/json"
	"os"
	"reflect"
	"testing"

	"github.com/stuffbucket/skills/server/internal/jsjson"
)

// testdata/search.json was recorded from router/scripts/search.js (stem,
// stemTokens, blendedSearch over createFuse with fuse.js 7.5.0) on a frozen
// catalog and semantic index.
type fixture struct {
	Docs       []json.RawMessage    `json:"docs"`
	Semantic   json.RawMessage      `json:"semantic"`
	Stems      [][2]string          `json:"stems"`
	TokenCases []json.RawMessage    `json:"tokenCases"`
	Blended    [][2]json.RawMessage `json:"blended"`
}

func load(t *testing.T) fixture {
	t.Helper()
	data, err := os.ReadFile("testdata/search.json")
	if err != nil {
		t.Fatal(err)
	}
	var fx fixture
	if err := json.Unmarshal(data, &fx); err != nil {
		t.Fatal(err)
	}
	return fx
}

func parse(t *testing.T, raw []byte) jsjson.Value {
	t.Helper()
	v, err := jsjson.Parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	return v
}

func TestStem(t *testing.T) {
	fx := load(t)
	if len(fx.Stems) < 1000 {
		t.Fatalf("only %d stem cases", len(fx.Stems))
	}
	for _, c := range fx.Stems {
		if got := Stem(c[0]); got != c[1] {
			t.Errorf("Stem(%q) = %q, want %q", c[0], got, c[1])
		}
	}
}

func TestStemTokens(t *testing.T) {
	fx := load(t)
	for _, raw := range fx.TokenCases {
		var c []json.RawMessage
		if err := json.Unmarshal(raw, &c); err != nil {
			t.Fatal(err)
		}
		var query string
		var want []string
		_ = json.Unmarshal(c[0], &query)
		_ = json.Unmarshal(c[1], &want)
		got := StemTokens(query)
		if len(got) == 0 && len(want) == 0 {
			continue
		}
		if !reflect.DeepEqual(got, want) {
			t.Errorf("StemTokens(%q) = %q, want %q", query, got, want)
		}
	}
	// JavaScript's \s includes NBSP and the U+2000 block.
	if got := StemTokens("tauri windows builds"); !reflect.DeepEqual(got, []string{"tauri", "window", "build"}) {
		t.Errorf("unicode whitespace split = %q", got)
	}
}

func TestSemanticTerms(t *testing.T) {
	cases := map[string][]string{
		"Fix a failing unit test": {"fix", "failing", "unit", "test"},
		"snake_case x9 9lives":    {"x9"},
		"café tauri-v2":           {"caf", "tauri", "v2"},
		"a b c":                   nil,
	}
	for q, want := range cases {
		if got := semanticTerms(q); (len(got) != 0 || len(want) != 0) && !reflect.DeepEqual(got, want) {
			t.Errorf("semanticTerms(%q) = %q, want %q", q, got, want)
		}
	}
}

func TestBlended(t *testing.T) {
	fx := load(t)
	items := make([]Item, len(fx.Docs))
	for i, raw := range fx.Docs {
		d := parse(t, raw)
		items[i] = Item{ID: d.Get("name").S, Name: d.Get("name"), Tags: d.Get("tags"), Description: d.Get("description")}
	}
	s := NewSearcher(items)
	sem := NewSemanticIndex(parse(t, fx.Semantic))
	for _, c := range fx.Blended {
		var query string
		var want []string
		_ = json.Unmarshal(c[0], &query)
		_ = json.Unmarshal(c[1], &want)
		refs, err := s.Blended(query, sem)
		if err != nil {
			t.Errorf("%q: %v", query, err)
			continue
		}
		var got []string
		for _, r := range refs {
			if len(got) == len(want) {
				break
			}
			got = append(got, items[r].ID)
		}
		if (len(got) != 0 || len(want) != 0) && !reflect.DeepEqual(got, want) {
			t.Errorf("Blended(%q)\n got  %q\n want %q", query, got, want)
		}
	}
}

func TestConstructorTermIsNotIterable(t *testing.T) {
	s := NewSearcher([]Item{{ID: "a", Name: jsjson.Str("a")}})
	sem := NewSemanticIndex(jsjson.Obj())
	for _, q := range []string{"constructor", "constructors"} {
		if _, err := s.Blended(q, sem); err != ErrNotIterable {
			t.Errorf("Blended(%q) err = %v, want ErrNotIterable", q, err)
		}
	}
}
