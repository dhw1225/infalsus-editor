import { describe, expect, it } from "vitest";
import {
  createFlickVisualShape, createPerspectiveFlickShape, createGroundHeadShape, createPerspectiveLayout,
  groundMaterialBand, GROUND_NOTE_PROFILE,
} from "../src/core";
import { PERSPECTIVE_THEME } from "../src/components/perspective/perspectiveTheme";
import { TIMELINE_COLORS } from "../src/components/timeline/timelineGeometry";

describe("original note appearance geometry", () => {
  it("keeps yellow/green directions consistent between perspective and timeline", () => {
    expect(PERSPECTIVE_THEME.flickLeft).toBe(Number.parseInt(TIMELINE_COLORS.flickLeft.slice(1), 16));
    expect(PERSPECTIVE_THEME.flickRight).toBe(Number.parseInt(TIMELINE_COLORS.flickRight.slice(1), 16));
  });

  it("keeps both directions above SKY without changing their timing anchors", () => {
    for (const span of [0, 0.01, 2, 16, 80, 400]) {
      for (const direction of ["left", "right"] as const) {
        const shape = createFlickVisualShape({ x: 10, y: 50 }, { x: 10 + span, y: 50 }, direction);
        for (const point of [...shape.base, ...shape.terminal, ...shape.core]) {
          expect(Number.isFinite(point.x) && Number.isFinite(point.y)).toBe(true);
          expect(point.x).toBeGreaterThanOrEqual(10 - 181 - 1e-8);
          expect(point.x).toBeLessThanOrEqual(10 + span + 181 + 1e-8);
          expect(point.y).toBeLessThanOrEqual(50 + 1e-8);
        }
        expect(shape.tail.y).toBe(50);
        expect(shape.terminalCenter.y).toBe(50);
      }
    }
  });

  it("stretches backing while retaining bar dimensions for ordinary and wide Flicks", () => {
    const bounds = (span: number, scale: number) => {
      const { terminal } = createFlickVisualShape({ x: 0, y: 0 }, { x: span, y: 0 }, "left", scale);
      return {
        width: Math.max(...terminal.map(p => p.x)) - Math.min(...terminal.map(p => p.x)),
        height: Math.max(...terminal.map(p => p.y)) - Math.min(...terminal.map(p => p.y)),
      };
    };
    expect(bounds(80, 1)).toEqual(bounds(400, 1));
    expect(bounds(2, 1)).toEqual(bounds(400, 1));
    expect(bounds(80, 0.5)).toEqual({ width: 25, height: 52 });
  });

  it("projects a fixed physical cap for narrow and wide Flicks at every depth", () => {
    const layout = createPerspectiveLayout(1920, 1080);
    let previousHeight = Infinity;
    for (const depth of [0, 0.1, 0.3, 0.6, 1]) {
      const narrow = createPerspectiveFlickShape(layout, 0.5, 0.5 + 1 / 64, depth, "left");
      const wide = createPerspectiveFlickShape(layout, 0.5, 1, depth, "left");
      narrow.terminal.forEach((point, index) => {
        expect(point.x).toBeCloseTo(wide.terminal[index].x, 8);
        expect(point.y).toBeCloseTo(wide.terminal[index].y, 8);
      });
      const capWidth = Math.max(...narrow.terminal.map(p => p.x)) - Math.min(...narrow.terminal.map(p => p.x));
      const height = Math.max(...narrow.terminal.map(p => p.y)) - Math.min(...narrow.terminal.map(p => p.y));
      expect(height / capWidth).toBeGreaterThan(2);
      const baseWidth = Math.max(...narrow.base.map(p => p.x)) - Math.min(...narrow.base.map(p => p.x));
      expect(baseWidth).toBeGreaterThan(capWidth * 2.5);
      expect(height).toBeGreaterThan(0);
      expect(height).toBeLessThan(previousHeight);
      if (depth === 0) expect(height).toBeGreaterThan(90);
      previousHeight = height;
    }
  });

  it("gives a spanning head only two caps and no internal lane seams", () => {
    const layout = createPerspectiveLayout(1440, 900);
    const wide = createGroundHeadShape(layout, 1, 2, 0.1);
    const single = createGroundHeadShape(layout, 1, 1, 0.1);
    expect(wide.leftCap).toEqual(single.leftCap);
    expect(wide.rightCap).toEqual(createGroundHeadShape(layout, 2, 1, 0.1).rightCap);
    expect(wide.inset.length).toBeGreaterThan(single.inset.length);
    // Material has no cap at the internal coordinate 2.
    const middleX = layout.centerX;
    expect(wide.leftCap.every(p => p.x < middleX)).toBe(true);
  });

  it("clips material bands without turning clipped edges into false caps", () => {
    const layout = createPerspectiveLayout(1440, 900);
    const near = createGroundHeadShape(layout, 1, 1, 0);
    expect(near.frontRim).toEqual([]);
    const far = createGroundHeadShape(layout, 1, 1, 1);
    expect(far.backRim).toEqual([]);
    expect(groundMaterialBand(layout, 1, 1, 1.1, 1.2)).toEqual([]);
    for (const lane of [0, 1, 5]) {
      for (const depth of [0, 0.1, 0.8, 1]) {
        const shape = createGroundHeadShape(layout, lane, 1, depth);
        expect(shape.outer.length).toBeGreaterThan(0);
        expect(shape.outer.every(p => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);
      }
    }
    expect(Object.isFrozen(GROUND_NOTE_PROFILE)).toBe(true);
  });
});
