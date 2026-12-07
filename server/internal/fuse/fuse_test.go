package fuse

import (
	"bufio"
	"encoding/json"
	"math"
	"os"
	"strconv"
	"strings"
	"testing"

	"github.com/stuffbucket/skills/server/internal/jsjson"
)

// TestPowCorrectlyRounded checks jsPow against x**y rounded from an
// 80-digit decimal evaluation (testdata/pow.txt). The first row is a case
// macOS libm misrounds (0.9678003403285619); glibc and this port agree on
// the correctly rounded 0.967800340328562.
func TestPowCorrectlyRounded(t *testing.T) {
	f, err := os.Open("testdata/pow.txt")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	n := 0
	for sc.Scan() {
		line := sc.Text()
		if strings.HasPrefix(line, "#") {
			continue
		}
		p := strings.Fields(line)
		bits := make([]uint64, 3)
		for i := range p {
			bits[i], _ = strconv.ParseUint(p[i], 16, 64)
		}
		x, y := math.Float64frombits(bits[0]), math.Float64frombits(bits[1])
		if got := math.Float64bits(jsPow(x, y)); got != bits[2] {
			t.Errorf("jsPow(%v, %v) = %v, want %v", x, y, math.Float64frombits(got), math.Float64frombits(bits[2]))
		}
		n++
	}
	if n < 250 {
		t.Fatalf("only %d pow cases", n)
	}
}

func TestPowSpecialCases(t *testing.T) {
	cases := []struct{ x, y, want float64 }{
		{4, 0.5, 2},
		{1, math.Inf(1), math.NaN()},
		{0.5, 0, 1},
		{0.3, 1, 0.3},
		{0.3, 2, 0.3 * 0.3},
		{1, 0.7, 1},
	}
	for _, c := range cases {
		got := jsPow(c.x, c.y)
		if math.IsNaN(c.want) != math.IsNaN(got) || (!math.IsNaN(got) && got != c.want) {
			t.Errorf("jsPow(%v, %v) = %v, want %v", c.x, c.y, got, c.want)
		}
	}
}

type fixtureDoc struct {
	Name        json.RawMessage `json:"name"`
	Tags        json.RawMessage `json:"tags"`
	Stemmed     json.RawMessage `json:"_stemmed"`
	Description json.RawMessage `json:"description"`
}

type fixtureCase struct {
	Query   string        `json:"query"`
	Results [][2]*float64 `json:"results"`
	Total   int           `json:"total"`
}

func raw(t *testing.T, r json.RawMessage) jsjson.Value {
	if len(r) == 0 {
		return jsjson.Value{}
	}
	v, err := jsjson.Parse(r)
	if err != nil {
		t.Fatal(err)
	}
	return v
}

func ulps(a, b float64) uint64 {
	x, y := math.Float64bits(a), math.Float64bits(b)
	if x > y {
		return x - y
	}
	return y - x
}

// TestFuseScores replays fuse.search() results recorded from the installed
// fuse.js 7.5.0 (testdata/fuse-scores.json: the router's keys, weights and
// options over a frozen catalog). Scores must agree bit-for-bit except where
// the recording platform's libm pow was off by an ulp; those may differ by
// at most a few ulps and may swap only near-tied neighbours.
func TestFuseScores(t *testing.T) {
	data, err := os.ReadFile("testdata/fuse-scores.json")
	if err != nil {
		t.Fatal(err)
	}
	var fx struct {
		Docs  []fixtureDoc  `json:"docs"`
		Cases []fixtureCase `json:"cases"`
	}
	if err := json.Unmarshal(data, &fx); err != nil {
		t.Fatal(err)
	}
	values := make([][]jsjson.Value, len(fx.Docs))
	for i, d := range fx.Docs {
		values[i] = []jsjson.Value{raw(t, d.Name), raw(t, d.Tags), raw(t, d.Stemmed), raw(t, d.Description)}
	}
	ix := New([]Key{{"name", 3}, {"tags", 2}, {"_stemmed", 1.5}, {"description", 1}}, values,
		Options{Threshold: 0.4, IgnoreLocation: true})

	const tolerance = 4
	compared, exact := 0, 0
	for _, c := range fx.Cases {
		got := ix.Search(c.Query)
		if len(got) != c.Total {
			t.Errorf("%q: %d results, want %d", c.Query, len(got), c.Total)
			continue
		}
		want := map[int]float64{}
		for _, r := range c.Results {
			if r[1] != nil {
				want[int(*r[0])] = *r[1]
			}
		}
		for i, r := range c.Results {
			wantRef := int(*r[0])
			if r[1] == nil {
				if got[i].Scored || got[i].Ref != wantRef {
					t.Errorf("%q[%d]: got %+v, want unscored ref %d", c.Query, i, got[i], wantRef)
				}
				continue
			}
			compared++
			wantScore := *r[1]
			if got[i].Score == wantScore && got[i].Ref == wantRef {
				exact++
				continue
			}
			if ulps(got[i].Score, wantScore) > tolerance {
				t.Errorf("%q[%d]: score %v (ref %d), want %v (ref %d)", c.Query, i, got[i].Score, got[i].Ref, wantScore, wantRef)
				continue
			}
			if got[i].Ref != wantRef {
				if ws, ok := want[got[i].Ref]; ok && ulps(ws, wantScore) > tolerance {
					t.Errorf("%q[%d]: ref %d, want %d (not a near tie)", c.Query, i, got[i].Ref, wantRef)
				}
			}
		}
	}
	t.Logf("%d scored positions, %d bit-exact", compared, exact)
	if compared < 1000 || float64(exact) < 0.995*float64(compared) {
		t.Errorf("too few bit-exact scores: %d of %d", exact, compared)
	}
}

func TestChunkedPattern(t *testing.T) {
	ix := New([]Key{{"name", 1}}, [][]jsjson.Value{
		{jsjson.Str(strings.Repeat("ab", 40))},
		{jsjson.Str("unrelated")},
	}, Options{Threshold: 0.4, IgnoreLocation: true})
	got := ix.Search(strings.Repeat("ab", 35))
	if len(got) != 1 || got[0].Ref != 0 {
		t.Fatalf("chunked search = %+v", got)
	}
}
