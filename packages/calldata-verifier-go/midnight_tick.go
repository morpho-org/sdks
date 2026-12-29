package calldataverifier

import "math/big"

var (
	midnightMaxTick      = big.NewInt(6744)
	midnightTickLogDelta = big.NewInt(4_987_541_511_039_073)
	midnightLn2          = big.NewInt(693_147_180_559_945_309)
	midnightExpOffset    = big.NewInt(322_611_214_989_459_870)
	midnightPriceStep    = big.NewInt(100_000_000_000)
	wadSquared           = new(big.Int).Mul(wad, wad)
)

// midnightTickPrice ports Midnight's TickLib.tickToPrice. The tick must be between zero and midnightMaxTick.
func midnightTickPrice(tick *big.Int) *big.Int {
	exponent := new(big.Int).Rsh(midnightMaxTick, 1)
	exponent.Sub(exponent, tick).Mul(exponent, midnightTickLogDelta)
	price := divHalfDown(wadSquared, new(big.Int).Add(wad, midnightExp(exponent)))
	return new(big.Int).Mul(divHalfDown(price, midnightPriceStep), midnightPriceStep)
}

func midnightExp(x *big.Int) *big.Int {
	if x.Sign() < 0 {
		return new(big.Int).Quo(wadSquared, midnightExp(new(big.Int).Neg(x)))
	}
	q := new(big.Int).Add(x, midnightExpOffset)
	q.Quo(q, midnightLn2)
	// The remainder can be negative, and Quo truncates toward zero as Solidity does.
	r := new(big.Int).Sub(x, new(big.Int).Mul(q, midnightLn2))
	second := new(big.Int).Mul(r, r)
	second.Quo(second, new(big.Int).Mul(big.NewInt(2), wad))
	third := new(big.Int).Mul(second, r)
	third.Quo(third, new(big.Int).Mul(big.NewInt(3), wad))
	sum := new(big.Int).Add(wad, r)
	sum.Add(sum, second).Add(sum, third)
	return sum.Lsh(sum, uint(q.Uint64()))
}

func divHalfDown(x, d *big.Int) *big.Int {
	half := new(big.Int).Sub(d, big.NewInt(1))
	half.Rsh(half, 1)
	return half.Add(half, x).Quo(half, d)
}
