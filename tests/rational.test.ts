import { describe, expect, it } from "vitest";
import {
  addRational,
  compareRational,
  formatRationalDisplay,
  parseRationalInput,
  rational,
  rationalEquals,
  rationalWithDenominator,
  subtractRational,
} from "../src/core";

describe("exact Rational comparison", () => {
  it("compares safe-integer fractions without converting them to floating point", () => {
    expect(compareRational(
      rational(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER - 1),
      rational(1),
    )).toBe(1);
    expect(compareRational(rational(-2, -4), rational(1, 2))).toBe(0);
    expect(compareRational(rational(-1, 3), rational(0))).toBe(-1);
  });

  it("reduces BigInt arithmetic intermediates before enforcing safe persistence", () => {
    const maximum = Number.MAX_SAFE_INTEGER;
    expect(addRational(rational(maximum - 1, maximum), rational(1, maximum)))
      .toEqual(rational(1));
    expect(subtractRational(rational(1), rational(1, maximum)))
      .toEqual(rational(maximum - 1, maximum));
  });
});

describe("Rational text input", () => {
  it("parses and reduces fractions, decimals, and integers exactly", () => {
    expect(parseRationalInput(" 6 / 16 ")).toEqual(rational(3, 8));
    expect(parseRationalInput("0.375")).toEqual(rational(3, 8));
    expect(parseRationalInput(".375")).toEqual(rational(3, 8));
    expect(parseRationalInput("1.")).toEqual(rational(1));
    expect(parseRationalInput("0")).toEqual(rational(0));
    expect(parseRationalInput("-0.25")).toEqual(rational(-1, 4));
  });

  it("rejects malformed, non-finite, unsafe, and zero-denominator values", () => {
    for (const input of ["", "1/0", "1/2/3", "Infinity", "NaN", "1e-3", "9007199254740992"]) {
      expect(() => parseRationalInput(input), input).toThrow();
    }
  });
});

describe("fixed-denominator Rational values", () => {
  it("preserves an intentional denominator without changing canonical math", () => {
    const value = rationalWithDenominator(32, 64);

    expect(value).toEqual({ numerator: 32, denominator: 64 });
    expect(rationalEquals(value, rational(1, 2))).toBe(true);
    expect(compareRational(value, rational(1, 2))).toBe(0);
    expect(() => rationalWithDenominator(1, 0)).toThrow(/positive/);
    expect(() => rationalWithDenominator(1, -2)).toThrow(/positive/);
  });
});

describe("compact Rational display", () => {
  it("keeps exact compact fractions and renders whole numbers without a denominator", () => {
    expect(formatRationalDisplay(rational(3, 8))).toEqual({
      text: "3/8",
      exactText: "3/8",
      approximated: false,
    });
    expect(formatRationalDisplay(rational(2, 2)).text).toBe("1");
    expect(formatRationalDisplay(rational(0, 37)).text).toBe("0");
  });

  it("uses the closest display fraction with a denominator no larger than 128", () => {
    const precise = rational(1234, 100_003);
    const before = structuredClone(precise);
    const display = formatRationalDisplay(precise);
    const shown = parseRationalInput(display.text);

    expect(shown.denominator).toBeLessThanOrEqual(128);
    expect(display.approximated).toBe(true);
    expect(display.exactText).toBe("1234/100003");
    expect(precise).toEqual(before);
    expect(rationalEquals(shown, precise)).toBe(false);
  });

  it("validates the display denominator limit", () => {
    expect(() => formatRationalDisplay(rational(1, 3), 0)).toThrow(/positive/);
  });
});
