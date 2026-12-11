// Exact rational handling for IEEE-754 doubles.
//
// Probabilities are stored as JS numbers. When a path is very long or its
// factors are tiny, the ordinary product underflows to 0 and cannot be read
// back. Each stored double is nevertheless an exact rational (integer over a
// power of two); multiplying those rationals with BigInt gives a verifiable
// path probability as numerator/denominator strings plus a high precision
// decimal rendering. This is a verification aid, not part of the hot DP.

const f64 = new Float64Array(1);
const u32 = new Uint32Array(f64.buffer);

export function doubleToFraction(value) {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError('Exact probability requires a positive finite number');
  }
  f64[0] = value;
  // Little-endian host (the target runtime is little-endian); read both words.
  const lo = u32[0] >>> 0;
  const hi = u32[1] >>> 0;
  const bits = (BigInt(hi) << 32n) | BigInt(lo);
  const sign = bits >> 63n;
  const exponent = Number((bits >> 52n) & 0x7ffn);
  let mantissa = bits & ((1n << 52n) - 1n);
  let numerator;
  let denominatorPower; // denominator = 2 ** denominatorPower
  if (exponent === 0) {
    // Subnormal: value = mantissa * 2**(-1074)
    numerator = mantissa;
    denominatorPower = 1074;
  } else {
    // Normal: value = (mantissa + 2**52) * 2**(exponent - 1023 - 52)
    numerator = mantissa + (1n << 52n);
    denominatorPower = 1075 - exponent; // 52 + 1023 - exponent
  }
  if (sign === 1n) numerator = -numerator;
  // Strip common powers of two so the fraction is canonical enough to compare.
  while (numerator !== 0n && (numerator & 1n) === 0n && denominatorPower > 0) {
    numerator >>= 1n;
    denominatorPower -= 1;
  }
  return { numerator, denominator: 1n << BigInt(denominatorPower) };
}

function gcdBig(a, b) {
  a = a < 0n ? -a : a;
  b = b < 0n ? -b : b;
  while (b) [a, b] = [b, a % b];
  return a;
}

export function multiplyFractions(fractions) {
  let num = 1n;
  let den = 1n;
  for (const f of fractions) {
    num *= f.numerator;
    den *= f.denominator;
  }
  const g = gcdBig(num, den);
  if (g > 1n) {
    num /= g;
    den /= g;
  }
  return { numerator: num, denominator: den };
}

// Render n/d as a decimal string with `digits` fractional digits (rounded).
export function fractionToDecimal({ numerator, denominator }, digits = 30) {
  const negative = numerator < 0n;
  let n = negative ? -numerator : numerator;
  const whole = n / denominator;
  let rem = n % denominator;
  let out = (negative ? '-' : '') + whole.toString(10) + '.';
  for (let i = 0; i < digits; i++) {
    rem *= 10n;
    const digit = rem / denominator;
    rem %= denominator;
    out += digit.toString(10);
  }
  // Round at the last retained digit using the remainder.
  if (rem * 2n >= denominator) {
    // Add one unit at the last decimal place via BigInt on the fractional word.
    const scaled = BigInt(out.replace('-', '').replace('.', '')) + 1n;
    const intPart = scaled / (10n ** BigInt(digits));
    const fracPart = (scaled % (10n ** BigInt(digits))).toString(10).padStart(digits, '0');
    out = (negative ? '-' : '') + intPart.toString(10) + '.' + fracPart;
  }
  return out;
}

export function exactProbabilityOf(factors, digits = 30) {
  const fraction = multiplyFractions(factors.map(doubleToFraction));
  return {
    numerator: fraction.numerator.toString(10),
    denominator: fraction.denominator.toString(10),
    decimal: fractionToDecimal(fraction, digits),
  };
}
