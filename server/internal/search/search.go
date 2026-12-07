// Package search ports plugins/stuffbucket/router/scripts/search.js: the
// stemmer, the semantic-index term lookup, the shared Fuse configuration,
// and blendedSearch.
package search

import (
	"errors"
	"math"
	"sort"
	"strings"

	"github.com/stuffbucket/skills/server/internal/fuse"
	"github.com/stuffbucket/skills/server/internal/jsjson"
	"github.com/stuffbucket/skills/server/internal/jsstr"
)

type stemRule struct{ suffix, replacement string }

var stemRules = []stemRule{
	{"ational", "ate"},
	{"tional", "tion"},
	{"encies", "ence"},
	{"izing", "ize"},
	{"ising", "ise"},
	{"ating", "ate"},
	{"ities", "ity"},
	{"ness", ""},
	{"ment", ""},
	{"ings", ""},
	{"tion", "t"},
	{"sion", "s"},
	{"ling", "le"},
	{"ally", "al"},
	{"ful", ""},
	{"ing", ""},
	{"ies", "y"},
	{"ous", ""},
	{"ive", ""},
	{"ble", ""},
	{"ers", ""},
	{"ion", ""},
	{"ed", ""},
	{"ly", ""},
	{"es", ""},
	{"er", ""},
	{"al", ""},
	{"s", ""},
}

// Stem is the lightweight Porter-ish suffix stripper from search.js.
func Stem(word string) string {
	w := jsstr.Lower(word)
	if jsstr.Len(w) < 4 {
		return w
	}
	for _, rule := range stemRules {
		if strings.HasSuffix(w, rule.suffix) {
			stemmed := w[:len(w)-len(rule.suffix)] + rule.replacement
			if jsstr.Len(stemmed) >= 3 {
				return stemmed
			}
		}
	}
	return w
}

// isTokenSeparator matches the class [\s,\-_].
func isTokenSeparator(r rune) bool {
	return jsstr.IsSpace(r) || r == ',' || r == '-' || r == '_'
}

// StemTokens is str.toLowerCase().split(/[\s,\-_]+/).filter(len >= 2).map(stem).
func StemTokens(s string) []string {
	lower := jsstr.Lower(s)
	var out []string
	start := 0
	flush := func(end int) {
		tok := lower[start:end]
		if jsstr.Len(tok) >= 2 {
			out = append(out, Stem(tok))
		}
	}
	inSep := false
	for i, r := range lower {
		if isTokenSeparator(r) {
			if !inSep {
				flush(i)
				inSep = true
			}
			continue
		}
		if inSep {
			start = i
			inSep = false
		}
	}
	if !inSep {
		flush(len(lower))
	}
	return out
}

var lookupSuffixes = []string{
	"ation", "ment", "ness", "ting", "ing", "ble", "ous", "ive", "ful", "ize",
	"ise", "ted", "led", "ged", "ked", "ned", "red", "sed", "ed", "ly", "er",
	"es", "al", "s",
}

// SemanticIndex is the parsed semantic-index.json: term -> [[id, score], ...].
type SemanticIndex struct {
	terms map[string]jsjson.Value
}

func NewSemanticIndex(v jsjson.Value) *SemanticIndex {
	idx := &SemanticIndex{terms: map[string]jsjson.Value{}}
	if v.Kind == jsjson.Object {
		for _, m := range v.O {
			idx.terms[m.Key] = m.Value
		}
	}
	return idx
}

// ErrNotIterable reproduces search.js iterating Object.prototype.constructor
// when a query term resolves to "constructor" (absent from the index).
var ErrNotIterable = errors.New("matches is not iterable")

// get is the JavaScript property read idx[term], including the one
// lowercase identifier-shaped key inherited from Object.prototype.
func (s *SemanticIndex) get(term string) (jsjson.Value, bool, error) {
	if v, ok := s.terms[term]; ok {
		return v, v.Truthy(), nil
	}
	if term == "constructor" {
		return jsjson.Value{}, true, ErrNotIterable
	}
	return jsjson.Value{}, false, nil
}

func (s *SemanticIndex) lookupTerm(term string) (jsjson.Value, bool, error) {
	if v, ok, err := s.get(term); ok {
		return v, true, err
	}
	n := jsstr.Len(term)
	for _, sfx := range lookupSuffixes {
		if n > len(sfx)+2 && strings.HasSuffix(term, sfx) {
			base := term[:len(term)-len(sfx)]
			if v, ok, err := s.get(base); ok {
				return v, true, err
			}
			if v, ok, err := s.get(base + "e"); ok {
				return v, true, err
			}
		}
	}
	return jsjson.Value{}, false, nil
}

func isWordByte(c byte) bool {
	return c == '_' || (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')
}

// semanticTerms is query.toLowerCase().match(/\b[a-z][a-z0-9]+\b/g). Without
// the u flag \b only sees ASCII word characters, so scanning UTF-8 bytes
// (non-ASCII bytes are never word characters) is exact.
func semanticTerms(query string) []string {
	s := jsstr.Lower(query)
	var out []string
	for i := 0; i < len(s); {
		c := s[i]
		if c >= 'a' && c <= 'z' && (i == 0 || !isWordByte(s[i-1])) {
			j := i + 1
			for j < len(s) && ((s[j] >= 'a' && s[j] <= 'z') || (s[j] >= '0' && s[j] <= '9')) {
				j++
			}
			if j-i >= 2 && (j == len(s) || !isWordByte(s[j])) {
				out = append(out, s[i:j])
				i = j
				continue
			}
		}
		i++
	}
	return out
}

// Item is one searchable skill: its id field (the skill name) and the
// values Fuse reads for name, tags, _stemmed and description.
type Item struct {
	ID          string
	Name        jsjson.Value
	Tags        jsjson.Value
	Description jsjson.Value
}

var fuseKeys = []fuse.Key{
	{Name: "name", Weight: 3},
	{Name: "tags", Weight: 2},
	{Name: "_stemmed", Weight: 1.5},
	{Name: "description", Weight: 1},
}

var fuseOptions = fuse.Options{Threshold: 0.4, IgnoreLocation: true}

// Searcher is createFuse(skills, Fuse).
type Searcher struct {
	items []Item
	index *fuse.Index
}

// spreadTags is the elements `...(s.tags || [])` contributes to an array.
func spreadTags(tags jsjson.Value) []jsjson.Value {
	if !tags.Truthy() {
		return nil
	}
	switch tags.Kind {
	case jsjson.Array:
		return tags.A
	case jsjson.String:
		var out []jsjson.Value
		for _, r := range tags.S {
			out = append(out, jsjson.Str(string(r)))
		}
		return out
	}
	return nil
}

func NewSearcher(items []Item) *Searcher {
	values := make([][]jsjson.Value, len(items))
	for i, it := range items {
		parts := jsjson.Arr(append([]jsjson.Value{it.Name, it.Description}, spreadTags(it.Tags)...)...)
		stemmed := strings.Join(StemTokens(parts.Join(" ")), " ")
		values[i] = []jsjson.Value{it.Name, it.Tags, jsjson.Str(stemmed), it.Description}
	}
	return &Searcher{items: items, index: fuse.New(fuseKeys, values, fuseOptions)}
}

type scored struct {
	ref   int
	score float64
	has   bool
}

// Blended is blendedSearch(query, {fuse, items, semanticIdx, idField: "name"}).
// It returns indexes into the searcher's items in ranked order.
func (s *Searcher) Blended(query string, semantic *SemanticIndex) ([]int, error) {
	if query == "" {
		all := make([]int, len(s.items))
		for i := range all {
			all[i] = i
		}
		return all, nil
	}

	var semIDs []string
	haveSem := false
	if semantic != nil {
		terms := semanticTerms(query)
		if len(terms) > 0 {
			scores := newScoreMap()
			anyHit := false
			for _, term := range terms {
				matches, ok, err := semantic.lookupTerm(term)
				if err != nil {
					return nil, err
				}
				if !ok {
					continue
				}
				anyHit = true
				if err := addSemanticMatches(scores, matches); err != nil {
					return nil, err
				}
			}
			if anyHit {
				haveSem = true
				semIDs = scores.ranked(0.35)
			}
		}
	}

	stemmedQuery := strings.Join(StemTokens(query), " ")
	raw := s.index.Search(query)
	var stem []fuse.Result
	if stemmedQuery != jsstr.Lower(query) {
		stem = s.index.Search(stemmedQuery)
	}

	// fuseMap keeps first-insertion order and replaces an entry in place
	// when a later hit for the same id scores strictly lower.
	order := []string{}
	byID := map[string]*scored{}
	for _, r := range append(raw, stem...) {
		id := s.items[r.Ref].ID
		existing, ok := byID[id]
		if !ok {
			byID[id] = &scored{ref: r.Ref, score: r.Score, has: r.Scored}
			order = append(order, id)
			continue
		}
		if r.Scored && existing.has && r.Score < existing.score {
			*existing = scored{ref: r.Ref, score: r.Score, has: true}
		}
	}
	ranked := make([]scored, len(order))
	for i, id := range order {
		ranked[i] = *byID[id]
	}
	sortByScore(ranked)

	if haveSem && len(semIDs) > 0 {
		itemMap := map[string]int{}
		for i, it := range s.items {
			itemMap[it.ID] = i
		}
		seen := map[string]bool{}
		var result []int
		for _, id := range semIDs {
			if i, ok := itemMap[id]; ok {
				result = append(result, i)
				seen[id] = true
			}
		}
		for _, r := range ranked {
			id := s.items[r.ref].ID
			if !seen[id] {
				seen[id] = true
				result = append(result, r.ref)
			}
		}
		return result, nil
	}
	out := make([]int, len(ranked))
	for i, r := range ranked {
		out[i] = r.ref
	}
	return out, nil
}

// sortByScore is Array.prototype.sort with (a, b) => a.score - b.score.
// Unscored hits (blank stemmed queries) compare as NaN, which V8 treats as
// equal. Fuse emits scored hits in ascending order before any unscored
// ones, so such an array is a single non-descending TimSort run that V8
// leaves untouched; only fully scored arrays need sorting.
func sortByScore(r []scored) {
	for _, x := range r {
		if !x.has {
			return
		}
	}
	sort.SliceStable(r, func(i, j int) bool { return r[i].score < r[j].score })
}

// scoreMap mirrors the plain object `scores` keyed by skill id, including
// JavaScript's integer-key-first enumeration order for Object.entries.
type scoreMap struct {
	keys   []string
	values map[string]float64
}

func newScoreMap() *scoreMap { return &scoreMap{values: map[string]float64{}} }

func addSemanticMatches(scores *scoreMap, matches jsjson.Value) error {
	var items []jsjson.Value
	switch matches.Kind {
	case jsjson.Array:
		items = matches.A
	case jsjson.String:
		for _, r := range matches.S {
			items = append(items, jsjson.Str(string(r)))
		}
	default:
		return ErrNotIterable
	}
	for _, m := range items {
		var id, score jsjson.Value
		switch m.Kind {
		case jsjson.Array:
			if len(m.A) > 0 {
				id = m.A[0]
			}
			if len(m.A) > 1 {
				score = m.A[1]
			}
		case jsjson.String:
			u := jsstr.ToUTF16(m.S)
			if len(u) > 0 {
				id = jsjson.Str(jsstr.FromUTF16(u[:1]))
			}
			if len(u) > 1 {
				score = jsjson.Str(jsstr.FromUTF16(u[1:2]))
			}
		default:
			return errors.New("matches is not iterable")
		}
		key := id.ToString()
		prev, ok := scores.values[key]
		if !ok {
			scores.keys = append(scores.keys, key)
			prev = 0
		}
		scores.values[key] = jsMax(prev, toNumber(score))
	}
	return nil
}

func toNumber(v jsjson.Value) float64 {
	switch v.Kind {
	case jsjson.Number:
		return v.N
	case jsjson.Null:
		return 0
	case jsjson.Bool:
		if v.B {
			return 1
		}
		return 0
	}
	return math.NaN()
}

// jsMax is Math.max(a, b) for the `scores[id] || 0` pattern: a NaN or zero
// previous value is already coerced to 0 by the caller's `|| 0`.
func jsMax(prev, score float64) float64 {
	if math.IsNaN(prev) {
		prev = 0
	}
	if math.IsNaN(score) {
		return math.NaN()
	}
	return math.Max(prev, score)
}

func (s *scoreMap) ranked(minScore float64) []string {
	type kv struct {
		key   string
		score float64
	}
	var entries []kv
	for _, k := range orderedScoreKeys(s.keys) {
		entries = append(entries, kv{k, s.values[k]})
	}
	var kept []kv
	for _, e := range entries {
		if e.score >= minScore {
			kept = append(kept, e)
		}
	}
	sort.SliceStable(kept, func(i, j int) bool { return kept[i].score > kept[j].score })
	out := make([]string, len(kept))
	for i, e := range kept {
		out[i] = e.key
	}
	return out
}

func orderedScoreKeys(keys []string) []string {
	members := make([]jsjson.Member, len(keys))
	for i, k := range keys {
		members[i] = jsjson.Member{Key: k}
	}
	return jsjson.OrderedKeys(members)
}
