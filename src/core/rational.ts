import type { Rational } from "./types";

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    [x, y] = [y, x % y];
  }
  return x || 1;
}

export function rational(numerator: number, denominator = 1): Rational {
  if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator)) {
    throw new Error("Rational values must be safe integers");
  }
  if (denominator === 0) throw new Error("Rational denominator cannot be zero");
  const sign = denominator < 0 ? -1 : 1;
  const divisor = gcd(numerator, denominator);
  return {
    numerator: (numerator / divisor) * sign,
    denominator: Math.abs(denominator / divisor),
  };
}

export function rationalFromFloat(value: number, resolution = 1_000_000): Rational {
  if (!Number.isFinite(value)) throw new Error("Rational source must be finite");
  return rational(Math.round(value * resolution), resolution);
}

export function rationalToNumber(value: Rational): number {
  return value.numerator / value.denominator;
}

export function clampRational(value: Rational, min = 0, max = 1): Rational {
  return rationalFromFloat(Math.min(max, Math.max(min, rationalToNumber(value))));
}

export function addRational(a: Rational, b: Rational): Rational {
  return rational(
    a.numerator * b.denominator + b.numerator * a.denominator,
    a.denominator * b.denominator,
  );
}

export function subtractRational(a: Rational, b: Rational): Rational {
  return rational(
    a.numerator * b.denominator - b.numerator * a.denominator,
    a.denominator * b.denominator,
  );
}

