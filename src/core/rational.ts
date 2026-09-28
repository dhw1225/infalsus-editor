import type { Rational } from "./types";

export const RATIONAL_FLOAT_RESOLUTION = 1_000_000;

/** Largest denominator of compact SKY coordinate display and native SKY rows. */
export const COMPACT_RATIONAL_MAX_DENOMINATOR = 128;

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    [x, y] = [y, x % y];
  }
  return x || 1;
}

function gcdBigInt(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    [x, y] = [y, x % y];
  }
  return x || 1n;
}

function rationalFromBigInt(numerator: bigint, denominator: bigint): Rational {
  if (denominator === 0n) throw new Error("Rational denominator cannot be zero");
  const sign = denominator < 0n ? -1n : 1n;
  const divisor = gcdBigInt(numerator, denominator);
  const normalizedNumerator = (numerator / divisor) * sign;
  const normalizedDenominator = (denominator / divisor) * sign;
  const safeMaximum = BigInt(Number.MAX_SAFE_INTEGER);
  if (normalizedNumerator < -safeMaximum
    || normalizedNumerator > safeMaximum
    || normalizedDenominator > safeMaximum) {
    throw new Error("Rational values must be safe integers");
  }
  return {
    numerator: Number(normalizedNumerator),
    denominator: Number(normalizedDenominator),
  };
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

/**
 * Creates a Rational with an intentional, non-reduced denominator.
 *
 * Most chart math should continue to use rational, which canonicalizes
 * values. Interactive horizontal SKY snapping is the exception: the native
 * position/width pair needs to retain the selected authoring denominator.
 */
export function rationalWithDenominator(numerator: number, denominator = 1): Rational {
  if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator)) {
    throw new Error("Rational values must be safe integers");
  }
  if (denominator <= 0) throw new Error("Rational denominator must be positive");
  return {
    numerator,
    denominator,
  };
}

export function rationalFromFloat(value: number, resolution = RATIONAL_FLOAT_RESOLUTION): Rational {
  if (!Number.isFinite(value)) throw new Error("Rational source must be finite");
  return rational(Math.round(value * resolution), resolution);
}

export function rationalToNumber(value: Rational): number {
  return value.numerator / value.denominator;
}

export function rationalEquals(a: Rational, b: Rational): boolean {
  const normalizedA = rational(a.numerator, a.denominator);
  const normalizedB = rational(b.numerator, b.denominator);
  return normalizedA.numerator === normalizedB.numerator
    && normalizedA.denominator === normalizedB.denominator;
}

export function compareRational(a: Rational, b: Rational): -1 | 0 | 1 {
  const normalizedA = rational(a.numerator, a.denominator);
  const normalizedB = rational(b.numerator, b.denominator);
  const left = BigInt(normalizedA.numerator) * BigInt(normalizedB.denominator);
  const right = BigInt(normalizedB.numerator) * BigInt(normalizedA.denominator);
  return left < right ? -1 : left > right ? 1 : 0;
}

export function parseRationalInput(input: string): Rational {
  const source = input.trim();
  const fractionMatch = /^([+-]?\d+)\s*\/\s*([+-]?\d+)$/.exec(source);
  if (fractionMatch) {
    const numerator = Number(fractionMatch[1]);
    const denominator = Number(fractionMatch[2]);
    if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator)) {
      throw new Error("Rational values must be safe integers");
    }
    return rational(numerator, denominator);
  }

  const decimalMatch = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))$/.exec(source);
  if (!decimalMatch) throw new Error("Invalid rational input");
  const wholeDigits = decimalMatch[2] ?? "0";
  const fractionalDigits = decimalMatch[3] ?? decimalMatch[4] ?? "";
  const denominator = 10 ** fractionalDigits.length;
  const unsignedNumerator = Number(`${wholeDigits}${fractionalDigits}`);
  const numerator = decimalMatch[1] === "-" ? -unsignedNumerator : unsignedNumerator;
  if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator)) {
    throw new Error("Rational values must be safe integers");
  }
  return rational(numerator, denominator);
}

export interface RationalDisplay {
  text: string;
  exactText: string;
  approximated: boolean;
}

function rationalText(value: Rational): string {
  return value.denominator === 1
    ? String(value.numerator)
    : `${value.numerator}/${value.denominator}`;
}

export function formatRationalDisplay(
  value: Rational,
  maxDenominator = COMPACT_RATIONAL_MAX_DENOMINATOR,
): RationalDisplay {
  if (!Number.isSafeInteger(maxDenominator) || maxDenominator < 1) {
    throw new Error("Maximum denominator must be a positive safe integer");
  }
  const exact = rational(value.numerator, value.denominator);
  const exactText = rationalText(exact);
  if (exact.denominator <= maxDenominator) {
    return { text: exactText, exactText, approximated: false };
  }

  let closest = rational(Math.round(rationalToNumber(exact)), 1);
  let closestError = Math.abs(rationalToNumber(exact) - rationalToNumber(closest));
  for (let denominator = 1; denominator <= maxDenominator; denominator += 1) {
    const candidate = rational(
      Math.round(rationalToNumber(exact) * denominator),
      denominator,
    );
    const error = Math.abs(rationalToNumber(exact) - rationalToNumber(candidate));
    if (error < closestError
      || (error === closestError && candidate.denominator < closest.denominator)) {
      closest = candidate;
      closestError = error;
    }
  }

  return {
    text: rationalText(closest),
    exactText,
    approximated: !rationalEquals(closest, exact),
  };
}

export function clampRational(value: Rational, min = 0, max = 1): Rational {
  return rationalFromFloat(Math.min(max, Math.max(min, rationalToNumber(value))));
}

export function addRational(a: Rational, b: Rational): Rational {
  return rationalFromBigInt(
    BigInt(a.numerator) * BigInt(b.denominator) + BigInt(b.numerator) * BigInt(a.denominator),
    BigInt(a.denominator) * BigInt(b.denominator),
  );
}

export function subtractRational(a: Rational, b: Rational): Rational {
  return rationalFromBigInt(
    BigInt(a.numerator) * BigInt(b.denominator) - BigInt(b.numerator) * BigInt(a.denominator),
    BigInt(a.denominator) * BigInt(b.denominator),
  );
}
