import { describe, expect, it } from "vitest";
import { createPerspectivePatternModel } from "../src/components/perspective/perspectivePatternModel";

describe("perspective pattern model", () => {
  it("is deterministic, deeply immutable, and seed-sensitive", () => {
    const first = createPerspectivePatternModel(0.271_828);
    const repeat = createPerspectivePatternModel(0.271_828);
    const alternate = createPerspectivePatternModel(0.618_034);

    expect(first).toEqual(repeat);
    expect(first).not.toEqual(alternate);
    expect(first).not.toBe(repeat);
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first.floorMotifs)).toBe(true);
    expect(Object.isFrozen(first.floorMotifs[0])).toBe(true);
    expect(Object.isFrozen(first.atmosphereTriangles[0])).toBe(true);
  });

  it("keeps projected motif parameters inside conservative scene bounds", () => {
    const model = createPerspectivePatternModel(-12.75);

    expect(model.seed).toBe(0.25);
    expect(model.floorMotifs.length).toBeGreaterThanOrEqual(8);
    for (const motif of model.floorMotifs) {
      expect(motif.laneCoordinate - motif.halfWidth).toBeGreaterThan(1);
      expect(motif.laneCoordinate + motif.halfWidth).toBeLessThan(5);
      expect(motif.depth - motif.halfDepth).toBeGreaterThanOrEqual(0);
      expect(motif.depth + motif.halfDepth).toBeLessThan(1);
      expect(motif.alpha).toBeGreaterThan(0);
      expect(motif.alpha).toBeLessThan(0.1);
    }

    expect(model.sideGrooveCoordinates).toHaveLength(26);
    expect(model.rulerDepths).toHaveLength(34);
    for (const triangle of model.atmosphereTriangles) {
      expect(triangle.depth).toBeGreaterThan(0);
      expect(triangle.depth).toBeLessThan(1);
      expect(triangle.outset).toBeGreaterThan(0);
      expect(triangle.outset).toBeLessThan(1);
      expect(triangle.alpha).toBeLessThan(0.2);
    }
  });

  it("falls back to a stable seed for non-finite input", () => {
    expect(createPerspectivePatternModel(Number.NaN))
      .toEqual(createPerspectivePatternModel(Number.POSITIVE_INFINITY));
  });
});
