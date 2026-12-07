// Package jsstr reproduces the JavaScript string semantics the router's
// observable output depends on: UTF-16 code-unit lengths and slicing,
// String.prototype.toLowerCase, the ECMAScript whitespace set used by
// trim() and /\s/, and the WHATWG UTF-8 decoder used by Node.
package jsstr

import (
	"strings"
	"unicode"
	"unicode/utf16"
	"unicode/utf8"
)

// ToUTF16 returns the UTF-16 code units of s, as a JavaScript string holds them.
func ToUTF16(s string) []uint16 {
	return utf16.Encode([]rune(s))
}

// FromUTF16 converts code units back to a Go string. Lone surrogates become
// U+FFFD because a Go (UTF-8) string cannot carry them.
func FromUTF16(u []uint16) string {
	return string(utf16.Decode(u))
}

// Len is the JavaScript length of s (UTF-16 code units).
func Len(s string) int {
	n := 0
	for _, r := range s {
		if r >= 0x10000 {
			n += 2
		} else {
			n++
		}
	}
	return n
}

// Slice returns s.slice(0, n) in UTF-16 code units.
func Slice(s string, n int) string {
	u := ToUTF16(s)
	if n >= len(u) {
		return s
	}
	return FromUTF16(u[:n])
}

// IsSpace reports whether r belongs to the ECMAScript WhiteSpace or
// LineTerminator sets, which define both /\s/ and String.prototype.trim.
func IsSpace(r rune) bool {
	switch r {
	case '\t', '\n', '\v', '\f', '\r', ' ', 0x00A0, 0x1680, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF:
		return true
	}
	return r >= 0x2000 && r <= 0x200A
}

// Trim is String.prototype.trim.
func Trim(s string) string { return strings.TrimFunc(s, IsSpace) }

// TrimEnd is String.prototype.trimEnd.
func TrimEnd(s string) string { return strings.TrimRightFunc(s, IsSpace) }

// CollapseSpace is s.replace(/\s+/g, " ").
func CollapseSpace(s string) string {
	var b strings.Builder
	inSpace := false
	for _, r := range s {
		if IsSpace(r) {
			if !inSpace {
				b.WriteByte(' ')
				inSpace = true
			}
			continue
		}
		inSpace = false
		b.WriteRune(r)
	}
	return b.String()
}

// Truncate implements the router's one-line description shortening:
// collapse whitespace, trim, and cut to n UTF-16 units with a trailing ellipsis.
func Truncate(s string, n int) string {
	oneLine := Trim(CollapseSpace(s))
	if Len(oneLine) > n {
		return Slice(oneLine, n-1) + "…"
	}
	return oneLine
}

// Lower is String.prototype.toLowerCase (locale-independent full mapping).
// Beyond the simple case mapping it applies the two unconditional or
// context-only SpecialCasing rules that toLowerCase honours: U+0130 maps to
// "i\u0307" (i + combining dot above) and capital sigma becomes final sigma at the end of a word.
func Lower(s string) string {
	ascii := true
	for i := 0; i < len(s); i++ {
		c := s[i]
		if c >= 0x80 {
			ascii = false
			break
		}
	}
	if ascii {
		return strings.ToLower(s)
	}
	runes := []rune(s)
	var b strings.Builder
	b.Grow(len(s))
	for i, r := range runes {
		switch r {
		case 0x0130:
			b.WriteString("i\u0307")
		case 0x03A3:
			if isFinalSigma(runes, i) {
				b.WriteRune(0x03C2)
			} else {
				b.WriteRune(0x03C3)
			}
		default:
			b.WriteRune(unicode.ToLower(r))
		}
	}
	return b.String()
}

func isCased(r rune) bool {
	return unicode.IsUpper(r) || unicode.IsLower(r) || unicode.IsTitle(r)
}

func isCaseIgnorable(r rune) bool {
	switch r {
	case '\'', '.', ':', '^', '`', 0x00A8, 0x00AD, 0x00AF, 0x00B4, 0x00B7, 0x00B8, 0x2018, 0x2019, 0x2024, 0x2027:
		return true
	}
	return unicode.In(r, unicode.Mn, unicode.Me, unicode.Cf, unicode.Lm, unicode.Sk)
}

func isFinalSigma(runes []rune, i int) bool {
	before := false
	for j := i - 1; j >= 0; j-- {
		if isCaseIgnorable(runes[j]) {
			continue
		}
		before = isCased(runes[j])
		break
	}
	if !before {
		return false
	}
	for j := i + 1; j < len(runes); j++ {
		if isCaseIgnorable(runes[j]) {
			continue
		}
		return !isCased(runes[j])
	}
	return true
}

// DecodeUTF8Lossy decodes bytes the way Node's Buffer#toString("utf8") does:
// each maximal invalid subpart (WHATWG Encoding) becomes one U+FFFD and a
// leading BOM is kept.
func DecodeUTF8Lossy(b []byte) string {
	if utf8.Valid(b) {
		return string(b)
	}
	var out strings.Builder
	out.Grow(len(b))
	i := 0
	for i < len(b) {
		c := b[i]
		if c < 0x80 {
			out.WriteByte(c)
			i++
			continue
		}
		var need int
		lower, upper := byte(0x80), byte(0xBF)
		switch {
		case c >= 0xC2 && c <= 0xDF:
			need = 1
		case c >= 0xE0 && c <= 0xEF:
			need = 2
			if c == 0xE0 {
				lower = 0xA0
			} else if c == 0xED {
				upper = 0x9F
			}
		case c >= 0xF0 && c <= 0xF4:
			need = 3
			if c == 0xF0 {
				lower = 0x90
			} else if c == 0xF4 {
				upper = 0x8F
			}
		default:
			out.WriteRune(utf8.RuneError)
			i++
			continue
		}
		j := i + 1
		ok := true
		for k := 0; k < need; k++ {
			if j >= len(b) || b[j] < lower || b[j] > upper {
				ok = false
				break
			}
			lower, upper = 0x80, 0xBF
			j++
		}
		if !ok {
			out.WriteRune(utf8.RuneError)
			i = j
			continue
		}
		out.Write(b[i:j])
		i = j
	}
	return out.String()
}

// DecodeUTF8Fatal is new TextDecoder("utf-8", {fatal: true}).decode(b):
// it rejects invalid input and strips one leading BOM.
func DecodeUTF8Fatal(b []byte) (string, bool) {
	if !utf8.Valid(b) {
		return "", false
	}
	s := string(b)
	return strings.TrimPrefix(s, "\uFEFF"), true
}
