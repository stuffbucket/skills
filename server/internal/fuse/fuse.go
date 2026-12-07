// Fuse.js scoring, ported to Go.
//
// This file is a translation of the parts of Fuse.js v7.5.0
// (https://github.com/krisk/Fuse, Copyright (c) Kiro Risk, Apache License 2.0)
// that the router exercises: weighted keys, string and array-of-string
// fields, the field-length norm, the Bitap matcher with 32-unit pattern
// chunking, score combination, and result ordering. Extended search,
// token search, logical queries, match indices, and limits are omitted.
// The Apache-2.0 notice ships with the runtime as LICENSE.fusejs.txt.
//
// All string arithmetic is in UTF-16 code units after JavaScript
// toLowerCase, because that is what Fuse.js measures and compares.

package fuse

import (
	"math"
	"sort"

	"github.com/stuffbucket/skills/server/internal/jsjson"
	"github.com/stuffbucket/skills/server/internal/jsstr"
)

// Options holds the configuration the router passes to Fuse. Defaults that
// the router never changes (location 0, distance 100, findAllMatches false,
// minMatchCharLength 1, case-insensitive, no diacritic folding, field norm
// weight 1) are fixed in the code below.
type Options struct {
	Threshold      float64
	IgnoreLocation bool
}

type Key struct {
	Name   string
	Weight float64
}

type entry struct {
	text []uint16 // lowercased UTF-16
	norm float64
}

type field struct {
	present bool
	isArray bool
	single  entry
	list    []entry
}

type record struct {
	idx    int
	fields []field
}

type Index struct {
	opts    Options
	weights []float64
	records []record
	size    int
}

// Result is one search hit. Scored is false only for a blank query, where
// Fuse.js returns every document without a score.
type Result struct {
	Ref    int
	Score  float64
	Scored bool
}

// New builds an index. values[i][k] is document i's value for keys[k],
// as JavaScript would read it with obj[key.Name].
func New(keys []Key, values [][]jsjson.Value, opts Options) *Index {
	total := 0.0
	for _, k := range keys {
		total += k.Weight
	}
	weights := make([]float64, len(keys))
	for i, k := range keys {
		weights[i] = k.Weight / total
	}
	nc := newNorm()
	ix := &Index{opts: opts, weights: weights, size: len(values)}
	for i, doc := range values {
		rec := record{idx: i, fields: make([]field, len(keys))}
		for k := range keys {
			var v jsjson.Value
			if k < len(doc) {
				v = doc[k]
			}
			rec.fields[k] = buildField(v, nc)
		}
		ix.records = append(ix.records, rec)
	}
	return ix
}

// fuseToString is Fuse's toString helper: null/undefined become "".
func fuseToString(v jsjson.Value) string {
	if !v.IsDefined() {
		return ""
	}
	if v.Kind == jsjson.Number && v.N == 0 && math.Signbit(v.N) {
		return "-0"
	}
	return v.ToString()
}

func isBlank(s string) bool { return jsstr.Trim(s) == "" }

func newEntry(s string, nc *normCache) entry {
	return entry{text: jsstr.ToUTF16(jsstr.Lower(s)), norm: nc.get(s)}
}

func buildField(v jsjson.Value, nc *normCache) field {
	switch v.Kind {
	case jsjson.Undefined, jsjson.Null, jsjson.Object:
		return field{}
	case jsjson.Array:
		f := field{present: true, isArray: true}
		for _, item := range v.A {
			if !item.IsDefined() {
				continue
			}
			text := fuseToString(item)
			if isBlank(text) {
				continue
			}
			f.list = append(f.list, newEntry(text, nc))
		}
		return f
	}
	text := fuseToString(v)
	if isBlank(text) {
		return field{}
	}
	return field{present: true, single: newEntry(text, nc)}
}

type normCache struct{ cache map[int]float64 }

func newNorm() *normCache { return &normCache{cache: map[int]float64{}} }

func isWordSeparator(r rune) bool {
	return (r >= 9 && r <= 13) || r == 32 || r == 160
}

func (n *normCache) get(value string) float64 {
	numTokens := 0
	inWord := false
	for _, r := range value {
		if !isWordSeparator(r) {
			if !inWord {
				numTokens++
				inWord = true
			}
		} else {
			inWord = false
		}
	}
	if numTokens == 0 {
		numTokens = 1
	}
	if v, ok := n.cache[numTokens]; ok {
		return v
	}
	const m = 1000.0
	v := math.Round(m/jsPow(float64(numTokens), 0.5)) / m
	n.cache[numTokens] = v
	return v
}

type match struct {
	score  float64
	weight float64
	norm   float64
}

// Search runs fuse.search(query) and returns hits ordered as Fuse.js
// orders them (score ascending, then document index).
func (ix *Index) Search(query string) []Result {
	if isBlank(query) {
		out := make([]Result, ix.size)
		for i := range out {
			out[i] = Result{Ref: i}
		}
		return out
	}
	searcher := newBitap(query, ix.opts)
	var results []Result
	for _, rec := range ix.records {
		var matches []match
		for k, f := range rec.fields {
			if !f.present {
				continue
			}
			if f.isArray {
				for _, e := range f.list {
					if ok, score := searcher.searchIn(e.text); ok {
						matches = append(matches, match{score, ix.weights[k], e.norm})
					}
				}
				continue
			}
			if ok, score := searcher.searchIn(f.single.text); ok {
				matches = append(matches, match{score, ix.weights[k], f.single.norm})
			}
		}
		if len(matches) == 0 {
			continue
		}
		results = append(results, Result{Ref: rec.idx, Score: computeScore(matches), Scored: true})
	}
	sort.SliceStable(results, func(i, j int) bool {
		a, b := results[i], results[j]
		if a.Score == b.Score {
			return a.Ref < b.Ref
		}
		return a.Score < b.Score
	})
	return results
}

func computeScore(matches []match) float64 {
	total := 1.0
	for _, m := range matches {
		base := m.score
		if base == 0 && m.weight != 0 {
			base = epsilon
		}
		w := m.weight
		if w == 0 {
			w = 1
		}
		total *= jsPow(base, float64(w*m.norm))
	}
	return total
}

// epsilon is Number.EPSILON.
const epsilon = 2.220446049250313e-16

type chunk struct {
	pattern    []uint16
	alphabet   alphabet
	startIndex int
}

// alphabet is createPatternAlphabet's char -> bitmask object, with a
// direct table for ASCII.
type alphabet struct {
	ascii [128]int32
	other map[uint16]int32
}

func (a *alphabet) get(c uint16) int32 {
	if c < 128 {
		return a.ascii[c]
	}
	return a.other[c]
}

type bitap struct {
	opts    Options
	pattern []uint16
	chunks  []chunk
	scratch [2][]int32
}

const maxBits = 32

func newBitap(pattern string, opts Options) *bitap {
	b := &bitap{opts: opts, pattern: jsstr.ToUTF16(jsstr.Lower(pattern))}
	n := len(b.pattern)
	if n == 0 {
		return b
	}
	add := func(p []uint16, start int) {
		b.chunks = append(b.chunks, chunk{pattern: p, alphabet: patternAlphabet(p), startIndex: start})
	}
	if n > maxBits {
		remainder := n % maxBits
		end := n - remainder
		for i := 0; i < end; i += maxBits {
			add(b.pattern[i:i+maxBits], i)
		}
		if remainder != 0 {
			start := n - maxBits
			add(b.pattern[start:], start)
		}
	} else {
		add(b.pattern, 0)
	}
	return b
}

func patternAlphabet(p []uint16) alphabet {
	var a alphabet
	for i, c := range p {
		bit := int32(uint32(1) << uint(len(p)-i-1))
		if c < 128 {
			a.ascii[c] |= bit
			continue
		}
		if a.other == nil {
			a.other = map[uint16]int32{}
		}
		a.other[c] |= bit
	}
	return a
}

func equalUnits(a, b []uint16) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func (b *bitap) searchIn(text []uint16) (bool, float64) {
	if equalUnits(b.pattern, text) {
		return true, 0
	}
	total := 0.0
	has := false
	for i := range b.chunks {
		c := &b.chunks[i]
		ok, score := bitapSearch(text, c.pattern, &c.alphabet, c.startIndex, b.opts, &b.scratch)
		if ok {
			has = true
		}
		total += score
	}
	if !has {
		return false, 1
	}
	return true, total / float64(len(b.chunks))
}

func indexOf(text, pattern []uint16, from int) int {
	if from > len(text) {
		from = len(text)
	}
	for i := from; i+len(pattern) <= len(text); i++ {
		if equalUnits(text[i:i+len(pattern)], pattern) {
			return i
		}
	}
	return -1
}

// bitapScore is calcScore from Fuse's Bitap search (distance 100).
func bitapScore(errors, currentLocation, patternLen, expectedLocation int, ignoreLocation bool) float64 {
	const distance = 100
	accuracy := float64(errors) / float64(patternLen)
	if ignoreLocation {
		return accuracy
	}
	proximity := math.Abs(float64(expectedLocation - currentLocation))
	return accuracy + proximity/distance
}

// at reads a JavaScript array slot, where missing entries act as 0 in
// bitwise operations.
func at(arr []int32, i int) int32 {
	if i < len(arr) {
		return arr[i]
	}
	return 0
}

func bitapSearch(text, pattern []uint16, alpha *alphabet, location int, opts Options, scratch *[2][]int32) (bool, float64) {
	patternLen := len(pattern)
	textLen := len(text)
	expectedLocation := max(0, min(location, textLen))
	currentThreshold := opts.Threshold
	bestLocation := expectedLocation

	calcScore := func(errors, currentLocation int) float64 {
		return bitapScore(errors, currentLocation, patternLen, expectedLocation, opts.IgnoreLocation)
	}

	for {
		index := indexOf(text, pattern, bestLocation)
		if index < 0 {
			break
		}
		currentThreshold = math.Min(calcScore(0, index), currentThreshold)
		bestLocation = index + patternLen
	}

	bestLocation = -1
	var lastBitArr []int32
	finalScore := 1.0
	binMax := patternLen + textLen
	mask := int32(uint32(1) << uint(patternLen-1))

	for i := 0; i < patternLen; i++ {
		binMin := 0
		binMid := binMax
		for binMin < binMid {
			if calcScore(i, expectedLocation+binMid) <= currentThreshold {
				binMin = binMid
			} else {
				binMax = binMid
			}
			binMid = (binMax-binMin)/2 + binMin
		}
		binMax = binMid

		start := max(1, expectedLocation-binMid+1)
		finish := min(expectedLocation+binMid, textLen) + patternLen
		// scratch holds two reusable bit arrays; a fresh JavaScript Array
		// is all holes, so each use is cleared to zero first.
		buf := &scratch[i%2]
		if cap(*buf) < finish+2 {
			*buf = make([]int32, finish+2)
		}
		bitArr := (*buf)[:finish+2]
		clear(bitArr)
		bitArr[finish+1] = int32(uint32(1)<<uint(i)) - 1

		for j := finish; j >= start; j-- {
			currentLocation := j - 1
			var charMatch int32
			if currentLocation < textLen {
				charMatch = alpha.get(text[currentLocation])
			}
			bitArr[j] = (bitArr[j+1]<<1 | 1) & charMatch
			if i != 0 {
				bitArr[j] |= (at(lastBitArr, j+1)|at(lastBitArr, j))<<1 | 1 | at(lastBitArr, j+1)
			}
			if bitArr[j]&mask != 0 {
				finalScore = calcScore(i, currentLocation)
				if finalScore <= currentThreshold {
					currentThreshold = finalScore
					bestLocation = currentLocation
					if bestLocation <= expectedLocation {
						break
					}
					start = max(1, 2*expectedLocation-bestLocation)
				}
			}
		}
		if calcScore(i+1, expectedLocation) > currentThreshold {
			break
		}
		lastBitArr = bitArr
	}
	return bestLocation >= 0, math.Max(0.001, finalScore)
}
