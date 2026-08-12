import { describe, expect, it } from "vitest";
import {
  PERSPECTIVE_MATERIAL_CALIBRATION,
  PERSPECTIVE_THEME,
  judgementPulseAt,
  materialPulseAt,
} from "../src/components/perspective/perspectiveTheme";
import {
  chartTimeUniformSeconds,
  surfaceMaterialColors,
} from "../src/components/perspective/perspectiveSurfaceMaterial";
import { glowCompositionResolution } from "../src/components/perspective/usePerspectivePixi";

describe("perspective material timing", () => {
  it("derives deterministic bounded effects from chart time", () => {
    for (const timeUs of [0, 125_000, 1_000_000, 9_876_543]) {
      expect(materialPulseAt(timeUs)).toBe(materialPulseAt(timeUs));
      expect(materialPulseAt(timeUs)).toBeGreaterThanOrEqual(0.8);
      expect(materialPulseAt(timeUs)).toBeLessThanOrEqual(1);
      expect(judgementPulseAt(timeUs)).toBe(judgementPulseAt(timeUs));
      expect(judgementPulseAt(timeUs)).toBeGreaterThanOrEqual(0.78);
      expect(judgementPulseAt(timeUs)).toBeLessThanOrEqual(0.98);
    }
  });

  it("uses stable fallbacks for invalid chart times", () => {
    expect(materialPulseAt(Number.NaN)).toBe(0.9);
    expect(judgementPulseAt(Number.POSITIVE_INFINITY)).toBe(0.88);
  });

  it("maps the immutable scene palette into calibrated surface materials", () => {
    const floor = surfaceMaterialColors(PERSPECTIVE_THEME, "floor");
    const left = surfaceMaterialColors(PERSPECTIVE_THEME, "left-side");
    const right = surfaceMaterialColors(PERSPECTIVE_THEME, "right-side");
    const sky = surfaceMaterialColors(PERSPECTIVE_THEME, "sky");

    expect(Object.isFrozen(floor)).toBe(true);
    expect(floor).toEqual({
      near: PERSPECTIVE_THEME.floorNear,
      far: PERSPECTIVE_THEME.floorFar,
      opacity: PERSPECTIVE_MATERIAL_CALIBRATION.floorOpacity,
    });
    expect(left.near).toBe(PERSPECTIVE_THEME.leftSideNear);
    expect(right.near).toBe(PERSPECTIVE_THEME.rightSideNear);
    expect(sky.opacity).toBe(PERSPECTIVE_MATERIAL_CALIBRATION.skyOpacity);
  });

  it("freezes optional motion at a deterministic phase and caps glow resolution", () => {
    expect(chartTimeUniformSeconds(1_250_000, false)).toBe(1.25);
    expect(chartTimeUniformSeconds(1_250_000, true)).toBe(0);
    expect(chartTimeUniformSeconds(Number.NaN, false)).toBe(0);
    expect(glowCompositionResolution(1_440, 900, 1)).toBe(0.5);
    expect(glowCompositionResolution(1_440, 900, 2)).toBeCloseTo(1_024 / 2_880, 12);
    expect(glowCompositionResolution(8_000, 4_000, 2)).toBe(0.25);
  });
});
