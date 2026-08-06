import { describe, expect, it } from "vitest";
import {
  clampedSkyTranslation,
  legalGroundLaneStart,
  rationalFromFloat,
  rationalToNumber,
  resizeSkyPoint,
} from "../src/core";

describe("note editing geometry", () => {
  it("keeps ground notes in legal side and multi-lane ranges", () => {
    expect(legalGroundLaneStart(-3, 1)).toBe(0);
    expect(legalGroundLaneStart(8, 1)).toBe(5);
    expect(legalGroundLaneStart(0, 2)).toBe(1);
    expect(legalGroundLaneStart(5, 2)).toBe(3);
    expect(legalGroundLaneStart(4, 4)).toBe(1);
  });

  it("clamps a shared SKY translation by the outermost edge", () => {
    const bounds = [
      { left: 0.1, right: 0.3 },
      { left: 0.55, right: 0.9 },
    ];
    expect(clampedSkyTranslation(bounds, -0.4)).toBeCloseTo(-0.1);
    expect(clampedSkyTranslation(bounds, 0.4)).toBeCloseTo(0.1);
  });

  it("resizes one edge while keeping the opposite edge fixed", () => {
    const point = { center: rationalFromFloat(0.5), width: rationalFromFloat(0.2) };
    const left = resizeSkyPoint(point, "left", 0.2);
    expect(rationalToNumber(left.center)).toBeCloseTo(0.4);
    expect(rationalToNumber(left.width)).toBeCloseTo(0.4);
    expect(rationalToNumber(left.center) + rationalToNumber(left.width) / 2).toBeCloseTo(0.6);

    const minimum = resizeSkyPoint(point, "right", 0.400_001);
    expect(rationalToNumber(minimum.width)).toBeCloseTo(0.01);
    expect(rationalToNumber(minimum.center) - rationalToNumber(minimum.width) / 2).toBeCloseTo(0.4);
  });
});
