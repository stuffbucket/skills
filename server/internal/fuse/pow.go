package fuse

import (
	"math"
	"math/big"
	"sync"
)

// jsPow is Math.pow as Node computes it. V8 delegates to the platform C
// library's pow, which on the platforms Node ships for is (very nearly)
// correctly rounded; Go's math.Pow is not. This returns the correctly
// rounded result by evaluating exp(y·ln x) in 160-bit arithmetic, after the
// ECMAScript special cases.
func jsPow(x, y float64) float64 {
	switch {
	case math.IsNaN(y):
		return math.NaN()
	case y == 0:
		return 1
	case math.IsNaN(x):
		return math.NaN()
	case math.IsInf(y, 0) && (x == 1 || x == -1):
		return math.NaN()
	case x == 1:
		return 1
	case y == 1:
		return x
	case y == 2:
		return x * x
	case y == 0.5 && x >= 0 && !math.IsInf(x, 0):
		return math.Sqrt(x)
	case x <= 0 || math.IsInf(x, 0) || math.IsInf(y, 0):
		// Outside the router's domain (scores are in (0, 1]); Go follows the
		// same IEEE special-case table here.
		return math.Pow(x, y)
	}
	key := [2]uint64{math.Float64bits(x), math.Float64bits(y)}
	powCache.Lock()
	v, ok := powCache.m[key]
	powCache.Unlock()
	if ok {
		return v
	}

	v = correctlyRoundedPow(x, y)

	powCache.Lock()
	if len(powCache.m) >= 1<<16 {
		powCache.m = map[[2]uint64]float64{}
	}
	powCache.m[key] = v
	powCache.Unlock()
	return v
}

var powCache = struct {
	sync.Mutex
	m map[[2]uint64]float64
}{m: map[[2]uint64]float64{}}

const powPrec = 160

func newF() *big.Float { return new(big.Float).SetPrec(powPrec) }

var powLimit = newF().SetMantExp(newF().SetInt64(1), -powPrec-8)

// ln2Big is computed rather than transcribed: ln 2 = 2·atanh(1/3).
var ln2Big = atanh2(newF().Quo(newF().SetInt64(1), newF().SetInt64(3)))

// atanh2 returns 2·atanh(s) = ln((1+s)/(1-s)) for small |s|.
func atanh2(s *big.Float) *big.Float {
	s2 := newF().Mul(s, s)
	sum := newF().Set(s)
	term := newF().Set(s)
	t := newF()
	for k := int64(3); ; k += 2 {
		term.Mul(term, s2)
		t.Quo(term, newF().SetInt64(k))
		if t.Sign() == 0 || newF().Abs(t).Cmp(powLimit) < 0 {
			break
		}
		sum.Add(sum, t)
	}
	return sum.Mul(sum, newF().SetInt64(2))
}

// bigLog returns ln x for finite x > 0.
func bigLog(x float64) *big.Float {
	frac, exp := math.Frexp(x)
	if frac < math.Sqrt2/2 {
		frac *= 2
		exp--
	}
	m := newF().SetFloat64(frac)
	one := newF().SetInt64(1)
	lnm := atanh2(newF().Quo(newF().Sub(m, one), newF().Add(m, one)))
	return lnm.Add(lnm, newF().Mul(newF().SetInt64(int64(exp)), ln2Big))
}

// bigExp returns e^z: z = k·ln2 + r, then e^r by Taylor series on r/2^12
// squared back up.
func bigExp(z *big.Float) *big.Float {
	kf, _ := newF().Quo(z, ln2Big).Float64()
	k := math.Round(kf)
	r := newF().Sub(z, newF().Mul(newF().SetFloat64(k), ln2Big))
	const halvings = 12
	r.SetMantExp(r, -halvings)
	sum := newF().SetInt64(1)
	term := newF().SetInt64(1)
	for n := int64(1); ; n++ {
		term.Mul(term, r)
		term.Quo(term, newF().SetInt64(n))
		if term.Sign() == 0 || newF().Abs(term).Cmp(powLimit) < 0 {
			break
		}
		sum.Add(sum, term)
	}
	for i := 0; i < halvings; i++ {
		sum.Mul(sum, sum)
	}
	return sum.SetMantExp(sum, int(k))
}

func correctlyRoundedPow(x, y float64) float64 {
	z := bigLog(x)
	z.Mul(z, newF().SetFloat64(y))
	v, _ := bigExp(z).Float64()
	return v
}
