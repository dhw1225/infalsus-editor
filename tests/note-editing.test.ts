import { describe, expect, it } from "vitest";
import {
  clampedSkyPointTranslation,
  clampedSkyTranslation,
  clampedGroundTranslation,
  groundNotesOverlap,
  legalGroundLaneStart,
  mirroredNote,
  quantizedSkyCenter,
  rectangleIntersectsPolygon,
  rational,
  rationalEquals,
  rationalFromFloat,
  rationalToNumber,
  resizeSkyPoint,
  skyPointBoundsWithinTrack,
  subtractRational,
  translatedSkyCenter,
} from "../src/core";

function expectExactEdge(
  point: { center: { numerator: number; denominator: number }; width: { numerator: number; denominator: number } },
  edge: "left" | "right",
  expected: 0 | 1,
) {
  const centerNumerator = BigInt(point.center.numerator);
  const centerDenominator = BigInt(point.center.denominator);
  const widthNumerator = BigInt(point.width.numerator);
  const widthDenominator = BigInt(point.width.denominator);
  const edgeNumerator = 2n * centerNumerator * widthDenominator
    + (edge === "right" ? 1n : -1n) * widthNumerator * centerDenominator;
  const edgeDenominator = 2n * centerDenominator * widthDenominator;
  expect(edgeNumerator).toBe(BigInt(expected) * edgeDenominator);
}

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

  it("keeps a clamped boundary exact across the former alternating resize values", () => {
    const legacyDrift = {
      center: rational(540_001, 1_000_000),
      width: rational(919_999, 1_000_000),
    };
    for (const requestedLeft of [0.080_000_5, 0.080_001, 0.080_001_4, 0.080_001_5]) {
      const resized = resizeSkyPoint(legacyDrift, "left", requestedLeft);
      expect(skyPointBoundsWithinTrack(resized)).toBe(true);
      expectExactEdge(resized, "right", 1);
    }

    const leftBoundary = resizeSkyPoint(
      { center: rational(459_999, 1_000_000), width: rational(919_999, 1_000_000) },
      "right",
      0.92,
    );
    expect(skyPointBoundsWithinTrack(leftBoundary)).toBe(true);
    expectExactEdge(leftBoundary, "left", 0);
  });

  it("clamps shared SKY movement on the integer coordinate grid without changing widths", () => {
    const points = [
      { center: rational(1, 2), width: rational(2, 3) },
      { center: rational(1, 4), width: rational(1, 4) },
    ];
    for (const requested of [-1, 1]) {
      const delta = clampedSkyPointTranslation(points, requested);
      const moved = points.map((point) => ({
        center: translatedSkyCenter(point.center, delta),
        width: point.width,
      }));
      expect(Math.sign(delta)).toBe(Math.sign(requested));
      expect(moved.every(skyPointBoundsWithinTrack)).toBe(true);
      expect(moved.map((point) => point.width)).toEqual(points.map((point) => point.width));
      expect(rationalEquals(
        subtractRational(moved[1].center, moved[0].center),
        subtractRational(points[1].center, points[0].center),
      )).toBe(true);
    }
  });

  it("clamps newly placed SKY centres so their complete width remains on track", () => {
    const width = rational(9, 50);
    const left = { center: quantizedSkyCenter(0, width), width };
    const right = { center: quantizedSkyCenter(1, width), width };
    expect(skyPointBoundsWithinTrack(left)).toBe(true);
    expect(skyPointBoundsWithinTrack(right)).toBe(true);
    expectExactEdge(left, "left", 0);
    expectExactEdge(right, "right", 1);
  });

  it("treats Hold occupancy as a half-open ground interval", () => {
    const hold = { id: "hold", type: "hold" as const, timeUs: 100, durationUs: 100, laneStart: 2, laneSpan: 2 };
    expect(groundNotesOverlap(hold, { id: "start", type: "tap", timeUs: 100, laneStart: 3, laneSpan: 1 })).toBe(true);
    expect(groundNotesOverlap(hold, { id: "inside", type: "tap", timeUs: 199, laneStart: 2, laneSpan: 1 })).toBe(true);
    expect(groundNotesOverlap(hold, { id: "end", type: "tap", timeUs: 200, laneStart: 2, laneSpan: 1 })).toBe(false);
    expect(groundNotesOverlap(hold, { id: "other", type: "tap", timeUs: 150, laneStart: 4, laneSpan: 1 })).toBe(false);
  });

  it("clamps a shared ground translation without compressing the selection", () => {
    const notes = [
      { id: "side", type: "tap" as const, timeUs: 0, laneStart: 0, laneSpan: 1 },
      { id: "wide", type: "hold" as const, timeUs: 10, durationUs: 20, laneStart: 2, laneSpan: 2 },
    ];
    expect(clampedGroundTranslation(notes, -4)).toBe(0);
    expect(clampedGroundTranslation(notes, 4)).toBe(1);
  });

  it("mirrors SkyArea geometry and swaps its native boundary easing", () => {
    const skyArea = mirroredNote({
      id: "field",
      type: "field",
      segments: [{
        id: "segment",
        startUs: 0,
        endUs: 10,
        start: { center: rationalFromFloat(0.25), width: rationalFromFloat(0.2) },
        end: { center: rationalFromFloat(0.75), width: rationalFromFloat(0.3) },
        leftEasing: "ease-in",
        rightEasing: "ease-out",
      }],
    });
    expect(skyArea.type).toBe("field");
    if (skyArea.type !== "field") return;
    expect(rationalToNumber(skyArea.segments[0].start.center)).toBeCloseTo(0.75);
    expect(rationalToNumber(skyArea.segments[0].end.center)).toBeCloseTo(0.25);
    expect(skyArea.segments[0].leftEasing).toBe("ease-out");
    expect(skyArea.segments[0].rightEasing).toBe("ease-in");
  });

  it("mirrors Flick direction and normalizes only an existing native code", () => {
    const plain = mirroredNote({
      id: "plain",
      type: "flick",
      timeUs: 0,
      center: rationalFromFloat(0.2),
      width: rationalFromFloat(0.1),
      direction: "right",
    });
    expect(plain).toMatchObject({ direction: "left", nativeCode: undefined });
    const imported = mirroredNote({
      id: "imported",
      type: "flick",
      timeUs: 0,
      center: rationalFromFloat(0.2),
      width: rationalFromFloat(0.1),
      direction: "right",
      nativeCode: 99,
    });
    expect(imported).toMatchObject({ direction: "left", nativeCode: 16 });
  });

  it("detects marquee intersection with visible polygons", () => {
    const polygon = [{ x: 10, y: 10 }, { x: 30, y: 10 }, { x: 30, y: 30 }, { x: 10, y: 30 }];
    expect(rectangleIntersectsPolygon({ left: 0, top: 15, right: 15, bottom: 20 }, polygon)).toBe(true);
    expect(rectangleIntersectsPolygon({ left: 40, top: 40, right: 50, bottom: 50 }, polygon)).toBe(false);
  });
});
