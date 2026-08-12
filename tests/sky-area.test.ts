import { describe, expect, it } from "vitest";
import {
  applyEasing,
  SKY_AREA_BOUNDARY_TOLERANCE,
  skyAreaJoinSpans,
  skyAreaBoundsAt,
  skyAreaPointAt,
  initialSkyAreaSafetyState,
  rationalToNumber,
  skyPointBoundsWithinTrack,
  updateSkyAreaSafety,
  type SkyAreaSegment,
} from "../src/core";

const segment: SkyAreaSegment = {
  id: "segment",
  startUs: 0,
  endUs: 1_000_000,
  start: { center: { numerator: 1, denominator: 4 }, width: { numerator: 1, denominator: 5 } },
  end: { center: { numerator: 3, denominator: 4 }, width: { numerator: 2, denominator: 5 } },
  leftEasing: "ease-in",
  rightEasing: "ease-out",
};

describe("SkyArea interpolation and safety", () => {
  it("implements all three native easing curves", () => {
    expect(applyEasing("linear", 0.5)).toBeCloseTo(0.5);
    expect(applyEasing("ease-out", 0.5)).toBeCloseTo(Math.SQRT1_2);
    expect(applyEasing("ease-in", 0.5)).toBeCloseTo(1 - Math.SQRT1_2);
  });

  it("interpolates left and right boundaries independently", () => {
    const point = skyAreaPointAt(segment, 500_000);
    const left = 0.15 + 0.4 * (1 - Math.SQRT1_2);
    const right = 0.35 + 0.6 * Math.SQRT1_2;
    expect(rationalToNumber(point.center)).toBeCloseTo((left + right) / 2, 5);
    expect(rationalToNumber(point.width)).toBeCloseTo(right - left, 5);
    expect(skyPointBoundsWithinTrack(point)).toBe(true);
  });

  it("adds the confirmed 0.02 boundary tolerance", () => {
    const strict = skyAreaBoundsAt(segment, 0);
    const tolerant = skyAreaBoundsAt(segment, 0, true);
    expect(strict.left - tolerant.left).toBeCloseTo(SKY_AREA_BOUNDARY_TOLERANCE);
    expect(tolerant.right - strict.right).toBeCloseTo(SKY_AREA_BOUNDARY_TOLERANCE);
  });

  it("keeps overlapping SkyArea join areas seamless and exposes separated spans", () => {
    expect(skyAreaJoinSpans({ left: 0.2, right: 0.5 }, { left: 0.3, right: 0.7 }))
      .toEqual([{ left: 0.2, right: 0.3 }, { left: 0.5, right: 0.7 }]);
    expect(skyAreaJoinSpans({ left: 0.2, right: 0.5 }, { left: 0.2, right: 0.5 }))
      .toEqual([]);
    expect(skyAreaJoinSpans({ left: 0.2, right: 0.4 }, { left: 0.6, right: 0.8 }))
      .toEqual([{ left: 0.2, right: 0.4 }, { left: 0.6, right: 0.8 }]);
  });

  it("breaks after 150 ms continuously outside and enforces a 500 ms miss period", () => {
    const almostBroken = updateSkyAreaSafety(initialSkyAreaSafetyState(), 149_999, false);
    expect(almostBroken.broken).toBe(false);
    expect(almostBroken.remainingSafeUs).toBe(2);

    const broken = updateSkyAreaSafety(almostBroken, 1, false);
    expect(broken.broken).toBe(true);
    expect(broken.remainingForcedMissUs).toBe(500_000);

    const forced = updateSkyAreaSafety(broken, 100_000, true);
    expect(forced.broken).toBe(true);
    expect(forced.remainingForcedMissUs).toBe(400_000);
  });

  it("recovers safety at normal speed while inside", () => {
    const drained = updateSkyAreaSafety(initialSkyAreaSafetyState(), 100_000, false);
    const recovered = updateSkyAreaSafety(drained, 100_000, true);
    expect(recovered.remainingSafeUs).toBe(200_000);
    expect(recovered.broken).toBe(false);
  });
});
