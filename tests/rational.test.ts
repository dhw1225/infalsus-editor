import { describe, expect, it } from "vitest";
import {
  formatRationalDisplay,
  parseRationalInput,
  rational,
  rationalEquals,
} from "../src/core";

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
