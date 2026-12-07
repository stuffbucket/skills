package jsjson

import "testing"

// Expected values are JavaScript String(x) and JSON.stringify outputs.
func TestFormatNumber(t *testing.T) {
	cases := map[float64]string{
		0: "0", 1: "1", -1.5: "-1.5", 1e21: "1e+21", 1e-7: "1e-7",
		123456789012345680000: "123456789012345680000", 0.000001: "0.000001",
		1.5e-10: "1.5e-10", 9007199254740992: "9007199254740992",
		0.30000000000000004: "0.30000000000000004", 5e-324: "5e-324",
	}
	for in, want := range cases {
		if got := FormatNumber(in); got != want {
			t.Errorf("FormatNumber(%v) = %q, want %q", in, got, want)
		}
	}
}

func TestQuote(t *testing.T) {
	in := "a <>&\u0001\u007f\"\\\b\f\n\r\t"
	want := "\"a <>&\\u0001\u007f\\\"\\\\\\b\\f\\n\\r\\t\""
	if got := Quote(in); got != want {
		t.Errorf("Quote = %s, want %s", got, want)
	}
}

func TestParseAndStringify(t *testing.T) {
	v, err := Parse([]byte(`{"b":1,"2":true,"a":[],"o":{},"b":[1.0,"x",null],"1":null}`))
	if err != nil {
		t.Fatal(err)
	}
	got, _ := Stringify(v, "  ")
	want := "{\n  \"1\": null,\n  \"2\": true,\n  \"b\": [\n    1,\n    \"x\",\n    null\n  ],\n  \"a\": [],\n  \"o\": {}\n}"
	if got != want {
		t.Errorf("got\n%s\nwant\n%s", got, want)
	}
	if s := Arr(Str("a"), Value{}, NullV(), Num(2)).Join(","); s != "a,,,2" {
		t.Errorf("Join = %q", s)
	}
}
