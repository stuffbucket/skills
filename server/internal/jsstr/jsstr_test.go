package jsstr

import "testing"

// Expected values are the JavaScript results under Node.
func TestLower(t *testing.T) {
	if got := Lower("İSTANBUL ΟΔΟΣ Σ"); got != "i̇stanbul οδος σ" {
		t.Errorf("Lower = %q", got)
	}
}

func TestDecodeUTF8Lossy(t *testing.T) {
	got := DecodeUTF8Lossy([]byte{0xff, 0xe2, 0x82, 0x78, 0xed, 0xa0, 0x80, 0xf0, 0x9f, 0x98})
	if got != "��x����" {
		t.Errorf("DecodeUTF8Lossy = %q", got)
	}
}

func TestDecodeUTF8Fatal(t *testing.T) {
	if s, ok := DecodeUTF8Fatal([]byte("\uFEFFhi")); !ok || s != "hi" {
		t.Errorf("BOM not stripped: %q %v", s, ok)
	}
	if _, ok := DecodeUTF8Fatal([]byte{0xff}); ok {
		t.Error("invalid UTF-8 accepted")
	}
}

func TestTruncate(t *testing.T) {
	if got := Truncate("  a   b\n\tc  ", 140); got != "a b c" {
		t.Errorf("collapse = %q", got)
	}
	if got := Truncate("😀😀😀", 5); got != "😀😀…" {
		t.Errorf("utf16 cut = %q", got)
	}
	if Len("😀a") != 3 {
		t.Error("Len counts UTF-16 units")
	}
}
