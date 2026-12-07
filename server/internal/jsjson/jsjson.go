// Package jsjson models JSON values the way JavaScript sees them after
// JSON.parse, so the router can re-serialize index data with
// JSON.stringify(value, null, 2) byte-for-byte and coerce values with String().
package jsjson

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"sort"
	"strconv"
	"strings"
	"unicode/utf16"
	"unicode/utf8"
)

type Kind uint8

const (
	Undefined Kind = iota
	Null
	Bool
	Number
	String
	Array
	Object
)

// Value is a parsed JSON value. The zero Value is JavaScript undefined.
type Value struct {
	Kind Kind
	B    bool
	N    float64
	S    string
	A    []Value
	O    []Member
}

type Member struct {
	Key   string
	Value Value
}

func Str(s string) Value { return Value{Kind: String, S: s} }

// Get returns the named member of an object, or undefined.
func (v Value) Get(key string) Value {
	if v.Kind != Object {
		return Value{}
	}
	for _, m := range v.O {
		if m.Key == key {
			return m.Value
		}
	}
	return Value{}
}

// Truthy is JavaScript ToBoolean.
func (v Value) Truthy() bool {
	switch v.Kind {
	case Undefined, Null:
		return false
	case Bool:
		return v.B
	case Number:
		return v.N != 0 && !math.IsNaN(v.N)
	case String:
		return v.S != ""
	}
	return true
}

// IsDefined is the `value !== undefined && value !== null` check.
func (v Value) IsDefined() bool { return v.Kind != Undefined && v.Kind != Null }

// StrictEqual is === for primitives; objects and arrays are never equal
// because parsed values never share identity.
func StrictEqual(a, b Value) bool {
	if a.Kind != b.Kind {
		return false
	}
	switch a.Kind {
	case Undefined, Null:
		return true
	case Bool:
		return a.B == b.B
	case Number:
		return a.N == b.N
	case String:
		return a.S == b.S
	}
	return false
}

// ToString is JavaScript String(value).
func (v Value) ToString() string {
	switch v.Kind {
	case Undefined:
		return "undefined"
	case Null:
		return "null"
	case Bool:
		if v.B {
			return "true"
		}
		return "false"
	case Number:
		return FormatNumber(v.N)
	case String:
		return v.S
	case Array:
		return v.Join(",")
	}
	return "[object Object]"
}

// Join is Array.prototype.join: null and undefined elements become "".
func (v Value) Join(sep string) string {
	parts := make([]string, len(v.A))
	for i, e := range v.A {
		if e.IsDefined() {
			parts[i] = e.ToString()
		}
	}
	return strings.Join(parts, sep)
}

// Parse decodes one JSON document with JSON.parse semantics for object key
// order (duplicate keys keep their first position and last value).
func Parse(data []byte) (Value, error) {
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.UseNumber()
	v, err := parseValue(dec)
	if err != nil {
		return Value{}, err
	}
	if _, err := dec.Token(); err != io.EOF {
		return Value{}, errors.New("unexpected data after JSON value")
	}
	return v, nil
}

func parseValue(dec *json.Decoder) (Value, error) {
	tok, err := dec.Token()
	if err != nil {
		return Value{}, err
	}
	return fromToken(dec, tok)
}

func fromToken(dec *json.Decoder, tok json.Token) (Value, error) {
	switch t := tok.(type) {
	case nil:
		return Value{Kind: Null}, nil
	case bool:
		return Value{Kind: Bool, B: t}, nil
	case json.Number:
		f, err := strconv.ParseFloat(string(t), 64)
		if err != nil && !errors.Is(err, strconv.ErrRange) {
			return Value{}, err
		}
		return Value{Kind: Number, N: f}, nil
	case string:
		return Value{Kind: String, S: t}, nil
	case json.Delim:
		switch t {
		case '[':
			arr := Value{Kind: Array, A: []Value{}}
			for dec.More() {
				e, err := parseValue(dec)
				if err != nil {
					return Value{}, err
				}
				arr.A = append(arr.A, e)
			}
			if _, err := dec.Token(); err != nil {
				return Value{}, err
			}
			return arr, nil
		case '{':
			obj := Value{Kind: Object, O: []Member{}}
			index := map[string]int{}
			for dec.More() {
				kt, err := dec.Token()
				if err != nil {
					return Value{}, err
				}
				key, ok := kt.(string)
				if !ok {
					return Value{}, fmt.Errorf("invalid object key %v", kt)
				}
				val, err := parseValue(dec)
				if err != nil {
					return Value{}, err
				}
				if i, seen := index[key]; seen {
					obj.O[i].Value = val
					continue
				}
				index[key] = len(obj.O)
				obj.O = append(obj.O, Member{Key: key, Value: val})
			}
			if _, err := dec.Token(); err != nil {
				return Value{}, err
			}
			return obj, nil
		}
	}
	return Value{}, fmt.Errorf("unexpected token %v", tok)
}

// FormatNumber is ECMAScript Number::toString(10).
func FormatNumber(x float64) string {
	switch {
	case math.IsNaN(x):
		return "NaN"
	case math.IsInf(x, 1):
		return "Infinity"
	case math.IsInf(x, -1):
		return "-Infinity"
	case x == 0:
		return "0"
	case x < 0:
		return "-" + FormatNumber(-x)
	}
	e := strconv.FormatFloat(x, 'e', -1, 64)
	mant, expPart, _ := strings.Cut(e, "e")
	digits := strings.Replace(mant, ".", "", 1)
	exp, _ := strconv.Atoi(expPart)
	k := len(digits)
	n := exp + 1
	switch {
	case k <= n && n <= 21:
		return digits + strings.Repeat("0", n-k)
	case 0 < n && n <= 21:
		return digits[:n] + "." + digits[n:]
	case -6 < n && n <= 0:
		return "0." + strings.Repeat("0", -n) + digits
	}
	sign := "+"
	if n-1 < 0 {
		sign = "-"
	}
	abs := n - 1
	if abs < 0 {
		abs = -abs
	}
	if k == 1 {
		return digits + "e" + sign + strconv.Itoa(abs)
	}
	return digits[:1] + "." + digits[1:] + "e" + sign + strconv.Itoa(abs)
}

// Quote is JSON.stringify for a string (QuoteJSONString).
func Quote(s string) string {
	var b strings.Builder
	quoteTo(&b, s)
	return b.String()
}

func quoteTo(b *strings.Builder, s string) {
	const hex = "0123456789abcdef"
	b.WriteByte('"')
	for i := 0; i < len(s); {
		r, size := utf8.DecodeRuneInString(s[i:])
		if r == utf8.RuneError && size == 1 {
			// Invalid UTF-8 cannot come from a JavaScript string; mirror the
			// replacement Go's decoders already applied elsewhere.
			b.WriteString("�")
			i++
			continue
		}
		switch r {
		case '"':
			b.WriteString(`\"`)
		case '\\':
			b.WriteString(`\\`)
		case '\b':
			b.WriteString(`\b`)
		case '\f':
			b.WriteString(`\f`)
		case '\n':
			b.WriteString(`\n`)
		case '\r':
			b.WriteString(`\r`)
		case '\t':
			b.WriteString(`\t`)
		default:
			if r < 0x20 {
				b.WriteString(`\u00`)
				b.WriteByte(hex[r>>4])
				b.WriteByte(hex[r&0xF])
			} else if utf16.IsSurrogate(r) {
				fmt.Fprintf(b, `\u%04x`, r)
			} else {
				b.WriteString(s[i : i+size])
			}
		}
		i += size
	}
	b.WriteByte('"')
}

// Stringify is JSON.stringify(v, null, indent). An undefined top-level value
// yields ("", false).
func Stringify(v Value, indent string) (string, bool) {
	if v.Kind == Undefined {
		return "", false
	}
	var b strings.Builder
	writeValue(&b, v, indent, "")
	return b.String(), true
}

func writeValue(b *strings.Builder, v Value, indent, cur string) {
	switch v.Kind {
	case Undefined, Null:
		b.WriteString("null")
	case Bool:
		if v.B {
			b.WriteString("true")
		} else {
			b.WriteString("false")
		}
	case Number:
		if math.IsNaN(v.N) || math.IsInf(v.N, 0) {
			b.WriteString("null")
		} else {
			b.WriteString(FormatNumber(v.N))
		}
	case String:
		quoteTo(b, v.S)
	case Array:
		if len(v.A) == 0 {
			b.WriteString("[]")
			return
		}
		inner := cur + indent
		b.WriteByte('[')
		for i, e := range v.A {
			if i > 0 {
				b.WriteByte(',')
			}
			if indent != "" {
				b.WriteByte('\n')
				b.WriteString(inner)
			}
			writeValue(b, e, indent, inner)
		}
		if indent != "" {
			b.WriteByte('\n')
			b.WriteString(cur)
		}
		b.WriteByte(']')
	case Object:
		inner := cur + indent
		wrote := false
		b.WriteByte('{')
		for _, m := range orderedMembers(v.O) {
			if m.Value.Kind == Undefined {
				continue
			}
			if wrote {
				b.WriteByte(',')
			}
			wrote = true
			if indent != "" {
				b.WriteByte('\n')
				b.WriteString(inner)
			}
			quoteTo(b, m.Key)
			b.WriteByte(':')
			if indent != "" {
				b.WriteByte(' ')
			}
			writeValue(b, m.Value, indent, inner)
		}
		if wrote && indent != "" {
			b.WriteByte('\n')
			b.WriteString(cur)
		}
		b.WriteByte('}')
	}
}

// arrayIndex reports whether key is a canonical array index, which
// JavaScript enumerates before all other string keys, in ascending order.
func arrayIndex(key string) (uint64, bool) {
	if key == "" || len(key) > 10 || (len(key) > 1 && key[0] == '0') {
		return 0, false
	}
	n, err := strconv.ParseUint(key, 10, 64)
	if err != nil || n >= math.MaxUint32 {
		return 0, false
	}
	return n, true
}

func orderedMembers(members []Member) []Member {
	hasIndex := false
	for _, m := range members {
		if _, ok := arrayIndex(m.Key); ok {
			hasIndex = true
			break
		}
	}
	if !hasIndex {
		return members
	}
	var idx, rest []Member
	for _, m := range members {
		if _, ok := arrayIndex(m.Key); ok {
			idx = append(idx, m)
		} else {
			rest = append(rest, m)
		}
	}
	sort.SliceStable(idx, func(i, j int) bool {
		a, _ := arrayIndex(idx[i].Key)
		c, _ := arrayIndex(idx[j].Key)
		return a < c
	})
	return append(idx, rest...)
}

// OrderedKeys lists an object's keys in JavaScript property order.
func OrderedKeys(members []Member) []string {
	ordered := orderedMembers(members)
	keys := make([]string, len(ordered))
	for i, m := range ordered {
		keys[i] = m.Key
	}
	return keys
}

// Builder helpers for composing output objects in a fixed key order.

func Obj(members ...Member) Value { return Value{Kind: Object, O: members} }

func M(key string, v Value) Member { return Member{Key: key, Value: v} }

func Num(n float64) Value { return Value{Kind: Number, N: n} }

func BoolV(b bool) Value { return Value{Kind: Bool, B: b} }

func NullV() Value { return Value{Kind: Null} }

func Arr(items ...Value) Value {
	if items == nil {
		items = []Value{}
	}
	return Value{Kind: Array, A: items}
}
