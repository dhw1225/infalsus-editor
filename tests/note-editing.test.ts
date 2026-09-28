import { describe, expect, it } from "vitest";
import {
  DEFAULT_SKY_HORIZONTAL_DENOMINATOR,
  SKY_HORIZONTAL_DENOMINATORS,
  clampedSkyPointTranslation,
  clampedSkyTranslation,
  clampedGroundTranslation,
  createEmptyChart,
  groundConflictWitnesses,
  groundNotesOverlap,
  isLegalGroundLaneRange,
  legalGroundLaneStart,
  mirroredNote,
  normalizeSkyHorizontalDenominator,
  quantizedSkyCenter,
  rectangleIntersectsPolygon,
  rational,
  rationalEquals,
  rationalFromFloat,
  rationalToNumber,
  rationalWithDenominator,
  resizeSkyPoint,
  resizeSkyWidthSymmetric,
  resizeGroundSpan,
  skyHorizontalGuides,
  skyPointBoundsWithinTrack,
  snapSkyPointToDenominator,
  subtractRational,
  translatedSkyCenter,
  translatedSkyPoint,
  validateChart,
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

function exactEdge(
  point: { center: { numerator: number; denominator: number }; width: { numerator: number; denominator: number } },
  edge: "left" | "right",
) {
  return rational(
    2 * point.center.numerator * point.width.denominator
      + (edge === "right" ? 1 : -1) * point.width.numerator * point.center.denominator,
    2 * point.center.denominator * point.width.denominator,
  );
}

function expectFixedDenominator(
  point: { center: { denominator: number }; width: { denominator: number } },
  denominator: number,
) {
  expect(point.center.denominator).toBe(denominator);
  expect(point.width.denominator).toBe(denominator);
}

describe("note editing geometry", () => {
  it("normalizes the supported horizontal denominators", () => {
    expect(SKY_HORIZONTAL_DENOMINATORS).toEqual([16, 32, 64, 128]);
    expect(DEFAULT_SKY_HORIZONTAL_DENOMINATOR).toBe(64);
    for (const denominator of SKY_HORIZONTAL_DENOMINATORS) {
      expect(normalizeSkyHorizontalDenominator(denominator)).toBe(denominator);
    }
    expect(normalizeSkyHorizontalDenominator(79)).toBe(64);
    expect(normalizeSkyHorizontalDenominator(Number.NaN)).toBe(64);
  });

  it("quantizes SKY centre and width while retaining the selected denominator", () => {
    const aligned = snapSkyPointToDenominator({
      center: rational(39, 79),
      width: rational(19, 79),
    }, 64);

    expect(aligned).toEqual({
      center: { numerator: 32, denominator: 64 },
      width: { numerator: 15, denominator: 64 },
    });
    expectFixedDenominator(aligned, 64);
    expect(skyPointBoundsWithinTrack(aligned)).toBe(true);
  });

  it("builds a horizontal SKY guide for every selected denominator unit", () => {
    for (const denominator of SKY_HORIZONTAL_DENOMINATORS) {
      const guides = skyHorizontalGuides(denominator);
      expect(guides).toHaveLength(denominator + 1);
      expect(guides[0]).toEqual({ ratio: 0, emphasis: "major" });
      expect(guides[denominator / 4]).toEqual({ ratio: 0.25, emphasis: "major" });
      expect(guides[denominator / 2]).toEqual({ ratio: 0.5, emphasis: "center" });
      expect(guides[denominator * 3 / 4]).toEqual({ ratio: 0.75, emphasis: "major" });
      expect(guides[denominator]).toEqual({ ratio: 1, emphasis: "major" });
      expect(guides.filter((guide) => guide.emphasis === "minor")).toHaveLength(denominator - 4);
    }
    expect(skyHorizontalGuides(79)).toEqual(skyHorizontalGuides(64));
  });

  it("resizes Flick and SkyArea widths symmetrically around fixed centres", () => {
    const source = { center: rational(1, 2), width: rationalFromFloat(0.18) };
    for (const denominator of SKY_HORIZONTAL_DENOMINATORS) {
      const left = resizeSkyWidthSymmetric(source, "left", 0.375, undefined, denominator);
      const right = resizeSkyWidthSymmetric(source, "right", 0.625, undefined, denominator);
      for (const resized of [left, right]) {
        expect(rationalToNumber(resized.center)).toBe(0.5);
        expect(rationalToNumber(resized.width)).toBe(0.25);
        expect(resized.center.denominator).toBe(denominator);
        expect(resized.width.denominator).toBe(denominator);
        expect(rationalEquals(exactEdge(resized, "left"), rational(3, 8))).toBe(true);
        expect(rationalEquals(exactEdge(resized, "right"), rational(5, 8))).toBe(true);
        expect(skyPointBoundsWithinTrack(resized)).toBe(true);
      }
      expect(rationalEquals(
        subtractRational(left.center, right.center),
        rational(0),
      )).toBe(true);
      expect(rationalEquals(left.width, right.width)).toBe(true);
    }
  });

  it("rebuilds symmetric Flick/SkyArea width from the gesture snapshot", () => {
    const source = { center: rational(1, 2), width: rationalFromFloat(0.18) };
    const resizes = [0.624, 0.6241, 0.6242].map((requestedEdge) => (
      resizeSkyWidthSymmetric(source, "right", requestedEdge, undefined, 64)
    ));
    expect(resizes[0]).toEqual(resizes[1]);
    expect(resizes[1]).toEqual(resizes[2]);
    expect(resizes[0]).toMatchObject({
      center: { numerator: 32, denominator: 64 },
      width: { numerator: 16, denominator: 64 },
    });
  });

  it("clamps symmetric Flick/SkyArea width to the minimum and SKY boundaries", () => {
    const source = { center: rational(1, 2), width: rationalFromFloat(0.18) };
    const minimum = resizeSkyWidthSymmetric(source, "right", 0.500001, undefined, 64);
    expect(minimum).toMatchObject({
      center: { numerator: 32, denominator: 64 },
      width: { numerator: 1, denominator: 64 },
    });
    expect(skyPointBoundsWithinTrack(minimum)).toBe(true);

    const maximum = resizeSkyWidthSymmetric(source, "right", 1, undefined, 64);
    expect(rationalToNumber(maximum.center)).toBe(0.5);
    expect(rationalToNumber(maximum.width)).toBe(1);
    expect(skyPointBoundsWithinTrack(maximum)).toBe(true);

    const crossed = resizeSkyWidthSymmetric(source, "right", 0.4, undefined, 64);
    expect(crossed).toEqual(minimum);
  });

  it("keeps a non-aligned SKY centre exact while changing only its width", () => {
    const source = { center: rational(123, 256), width: rationalFromFloat(0.18) };
    const resized = resizeSkyWidthSymmetric(source, "right", 123 / 256 + 0.125);
    expect(resized.center).toEqual(source.center);
    expect(rationalToNumber(resized.width)).toBeCloseTo(0.25);
    expect(skyPointBoundsWithinTrack(resized)).toBe(true);
  });

  it("rebuilds both SKY resize edges from a stable snapshot", () => {
    const source = {
      center: rational(39, 79),
      width: rational(19, 79),
    };
    const leftResizes = [0.2, 0.200_1, 0.201].map((requestedEdge) => (
      resizeSkyPoint(source, "left", requestedEdge, undefined, 64)
    ));
    const rightResizes = [0.8, 0.800_1, 0.801].map((requestedEdge) => (
      resizeSkyPoint(source, "right", requestedEdge, undefined, 64)
    ));

    expect(leftResizes[0]).toEqual(leftResizes[1]);
    expect(leftResizes[1]).toEqual(leftResizes[2]);
    expect(rightResizes[0]).toEqual(rightResizes[1]);
    expect(rightResizes[1]).toEqual(rightResizes[2]);
    for (const resized of [...leftResizes, ...rightResizes]) {
      expectFixedDenominator(resized, 64);
      expect(skyPointBoundsWithinTrack(resized)).toBe(true);
    }
    expect(rationalEquals(exactEdge(leftResizes[0], "right"), rational(5, 8))).toBe(true);
    expect(rationalEquals(exactEdge(rightResizes[0], "left"), rational(25, 64))).toBe(true);
  });

  it("moves SKY points on the shared denominator grid without changing snapped widths", () => {
    const points = [
      { center: rational(39, 79), width: rational(19, 79) },
      { center: rational(1, 2), width: rational(1, 4) },
    ];
    const delta = clampedSkyPointTranslation(points, 0.17, 64);
    const moved = points.map((point) => translatedSkyPoint(point, delta, 64));
    const repeated = points.map((point) => translatedSkyPoint(point, delta, 64));

    expect(Number.isInteger(delta * 64)).toBe(true);
    expect(moved).toEqual(repeated);
    moved.forEach((point, index) => {
      expectFixedDenominator(point, 64);
      expect(point.width).toEqual(snapSkyPointToDenominator(points[index], 64).width);
      expect(skyPointBoundsWithinTrack(point)).toBe(true);
    });
  });

  it("moves aligned SKY points only in whole grid steps", () => {
    const onGrid = { center: rationalWithDenominator(20, 64), width: rationalWithDenominator(16, 64) };
    for (const requested of [0.001, 0.3 / 64, -0.3 / 64, 0.49 / 64]) {
      const delta = clampedSkyPointTranslation([onGrid], requested, 64);
      expect(delta).toBe(0);
      expect(translatedSkyPoint(onGrid, delta, 64)).toBe(onGrid);
    }
    const steps = [0.6, 1, 1.4, 1.6, 2.2, -0.6, -1.4, -1.6].map((units) => (
      clampedSkyPointTranslation([onGrid], units / 64, 64) * 64
    ));
    expect(steps).toEqual([1, 1, 1, 2, 2, -1, -1, -2]);
    expect(translatedSkyPoint(onGrid, 3 / 64, 64)).toEqual({
      center: { numerator: 23, denominator: 64 },
      width: { numerator: 16, denominator: 64 },
    });
  });

  it("steps an off-grid SKY centre to the adjacent grid line in the drag direction", () => {
    const offGrid = { center: rational(3, 10), width: rational(1, 4) };
    const moves = [1, 2, -1, -2].map((units) => (
      translatedSkyPoint(offGrid, clampedSkyPointTranslation([offGrid], units / 64, 64), 64)
    ));
    expect(moves.map((point) => point.center)).toEqual([
      { numerator: 20, denominator: 64 },
      { numerator: 21, denominator: 64 },
      { numerator: 19, denominator: 64 },
      { numerator: 18, denominator: 64 },
    ]);
    for (const point of moves) {
      expect(point.width).toEqual({ numerator: 16, denominator: 64 });
      expect(skyPointBoundsWithinTrack(point)).toBe(true);
    }
    expect(translatedSkyPoint(offGrid, clampedSkyPointTranslation([offGrid], 0.2 / 64, 64), 64))
      .toBe(offGrid);

    const halfUnit = { center: rationalWithDenominator(19, 64), width: rationalWithDenominator(8, 64) };
    expect(translatedSkyPoint(halfUnit, 1 / 32, 32).center).toEqual({ numerator: 10, denominator: 32 });
    expect(translatedSkyPoint(halfUnit, -1 / 32, 32).center).toEqual({ numerator: 9, denominator: 32 });
  });

  it("clamps aligned SKY steps without reversing the requested direction", () => {
    const edge = { center: rationalWithDenominator(56, 64), width: rationalWithDenominator(16, 64) };
    const inner = { center: rational(3, 10), width: rational(1, 4) };
    expect(clampedSkyPointTranslation([edge, inner], 5 / 64, 64)).toBe(0);
    expect(clampedSkyPointTranslation([edge, inner], -2 / 64, 64)).toBe(-2 / 64);
    const leftEdge = { center: rational(1, 8), width: rational(1, 4) };
    expect(clampedSkyPointTranslation([leftEdge], -1 / 64, 64)).toBe(0);
    expect(clampedSkyPointTranslation([leftEdge], 1 / 64, 64)).toBe(1 / 64);
  });

  it("keeps ground notes in legal side and multi-lane ranges", () => {
    expect(legalGroundLaneStart(-3, 1)).toBe(0);
    expect(legalGroundLaneStart(8, 1)).toBe(5);
    expect(legalGroundLaneStart(0, 2)).toBe(1);
    expect(legalGroundLaneStart(5, 2)).toBe(3);
    expect(legalGroundLaneStart(4, 4)).toBe(1);
  });

  it("accepts one side lane or one to four contiguous middle lanes", () => {
    expect(isLegalGroundLaneRange(0, 1)).toBe(true);
    expect(isLegalGroundLaneRange(5, 1)).toBe(true);
    expect(isLegalGroundLaneRange(3, 2)).toBe(true);
    expect(isLegalGroundLaneRange(1, 4)).toBe(true);
    expect(isLegalGroundLaneRange(0, 2)).toBe(false);
    expect(isLegalGroundLaneRange(5, 2)).toBe(false);
    expect(isLegalGroundLaneRange(4, 2)).toBe(false);
    expect(isLegalGroundLaneRange(2, 4)).toBe(false);
    expect(isLegalGroundLaneRange(-1, 1)).toBe(false);
    expect(isLegalGroundLaneRange(6, 1)).toBe(false);
    expect(isLegalGroundLaneRange(1, 0)).toBe(false);
    expect(isLegalGroundLaneRange(1.5, 1)).toBe(false);
  });

  it("uses the same ground lane rule as chart validation", () => {
    const chart = createEmptyChart("forbidden");
    for (let laneStart = -1; laneStart <= 6; laneStart += 1) {
      for (let laneSpan = 0; laneSpan <= 6; laneSpan += 1) {
        chart.notes = [{ id: "range", type: "tap", timeUs: 0, laneStart, laneSpan }];
        const laneErrors = validateChart(chart).filter((issue) => issue.code.startsWith("lane."));
        expect(isLegalGroundLaneRange(laneStart, laneSpan), `${laneStart}+${laneSpan}`)
          .toBe(laneErrors.length === 0);
      }
    }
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

  it("allows different ground ranges to overlap without a capacity warning", () => {
    const hold23 = { id: "hold23", type: "hold" as const, timeUs: 100, durationUs: 200, laneStart: 2, laneSpan: 2 };
    const hold34 = { id: "hold34", type: "hold" as const, timeUs: 100, durationUs: 200, laneStart: 3, laneSpan: 2 };
    const tap3 = { id: "tap3", type: "tap" as const, timeUs: 150, laneStart: 3, laneSpan: 1 };
    expect(groundConflictWitnesses([hold23, tap3])).toEqual([]);
    expect(groundConflictWitnesses([hold23, hold34, tap3])).toEqual([]);
  });

  it("rejects exact-range ground overlaps", () => {
    const hold2 = { id: "hold2", type: "hold" as const, timeUs: 100, durationUs: 200, laneStart: 2, laneSpan: 1 };
    const tap2 = { id: "tap2", type: "tap" as const, timeUs: 150, laneStart: 2, laneSpan: 1 };
    expect(groundConflictWitnesses([hold2, tap2])).not.toEqual([]);

    const hold23a = { id: "hold23a", type: "hold" as const, timeUs: 100, durationUs: 200, laneStart: 2, laneSpan: 2 };
    const hold23b = { id: "hold23b", type: "hold" as const, timeUs: 150, durationUs: 200, laneStart: 2, laneSpan: 2 };
    expect(groundConflictWitnesses([hold23a, hold23b])).toContainEqual(["hold23a", "hold23b"]);
  });

  it("releases a hold lane at its exclusive end time", () => {
    const hold23 = { id: "hold23", type: "hold" as const, timeUs: 100, durationUs: 100, laneStart: 2, laneSpan: 2 };
    const tap3 = { id: "tap3", type: "tap" as const, timeUs: 200, laneStart: 3, laneSpan: 1 };
    expect(groundConflictWitnesses([hold23, tap3])).toEqual([]);
  });

  it("allows six simultaneous notes without a multi-press capacity warning", () => {
    const notes = Array.from({ length: 6 }, (_, lane) => ({
      id: `lane${lane}`,
      type: "hold" as const,
      timeUs: 100,
      durationUs: 200,
      laneStart: lane,
      laneSpan: 1,
    }));
    expect(groundConflictWitnesses(notes)).toEqual([]);
  });

  it("rounds and clamps ground width boundaries while preserving the other edge", () => {
    const note = { id: "wide", type: "tap" as const, timeUs: 0, laneStart: 2, laneSpan: 2 };
    expect(resizeGroundSpan(note, "left", 2.6)).toEqual({ laneStart: 3, laneSpan: 1 });
    expect(resizeGroundSpan(note, "right", 4.6)).toEqual({ laneStart: 2, laneSpan: 3 });
    expect(resizeGroundSpan(note, "left", -10)).toEqual({ laneStart: 1, laneSpan: 3 });
    expect(resizeGroundSpan(note, "right", 10)).toEqual({ laneStart: 2, laneSpan: 3 });

    const single = { id: "single", type: "hold" as const, timeUs: 0, durationUs: 10, laneStart: 3, laneSpan: 1 };
    expect(resizeGroundSpan(single, "left", 5)).toEqual({ laneStart: 3, laneSpan: 1 });
    expect(resizeGroundSpan(single, "right", 1)).toEqual({ laneStart: 3, laneSpan: 1 });
  });

  it("does not resize side-lane notes through the ground width helper", () => {
    const leftSide = { id: "left", type: "tap" as const, timeUs: 0, laneStart: 0, laneSpan: 1 };
    const rightSide = { id: "right", type: "hold" as const, timeUs: 0, durationUs: 10, laneStart: 5, laneSpan: 1 };
    expect(resizeGroundSpan(leftSide, "right", 2)).toBeUndefined();
    expect(resizeGroundSpan(rightSide, "left", 4)).toBeUndefined();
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
