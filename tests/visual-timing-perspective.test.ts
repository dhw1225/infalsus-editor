import { describe, expect, it } from "vitest";
import {
  createEmptyChart,
  createFlickVisualShape,
  createPerspectiveLayout,
  depthAtY,
  GAMEPLAY_TRACK_GEOMETRY,
  groundBoundaryPoint,
  groundLaneCoordinatePoint,
  groundPositionAtScreen,
  groundSpanPoints,
  laneAtX,
  noteEndUs,
  noteStartUs,
  normalizeTrackSpeed,
  progressAtDepth,
  ratioAtX,
  skyPoint,
  skyPositionAtScreen,
  TRACK_VISUAL_LENGTH_US,
  VisualTimingMap,
  xAt,
  yAt,
  type SkyAreaGroup,
} from "../src/core";

describe("游戏式视觉时间映射", () => {
  it("uses the confirmed track span and round-trips depth", () => {
    const map = new VisualTimingMap(createEmptyChart("minimal"));
    const visibleEndUs = map.timeAtDepth(0, 1, 2);

    expect(visibleEndUs).toBe(Math.round(TRACK_VISUAL_LENGTH_US / 2));
    expect(map.depthAt(visibleEndUs, 0, 2)).toBeCloseTo(1, 6);
    expect(map.timeAtDepth(250_000, 0.625, 5.5)).toBe(
      Math.round(250_000 + 0.625 * TRACK_VISUAL_LENGTH_US / 5.5),
    );
  });

  it("integrates speed changes and lets the last same-time event win", () => {
    const chart = createEmptyChart("minimal");
    chart.events.push(
      { id: "first", type: "scroll-speed", timeUs: 1_000_000, multiplierMicro: 2_000_000 },
      { id: "last", type: "scroll-speed", timeUs: 1_000_000, multiplierMicro: 3_000_000 },
      { id: "later", type: "scroll-speed", timeUs: 2_000_000, multiplierMicro: 500_000 },
    );
    const map = new VisualTimingMap(chart);

    expect(map.multiplierAt(999_999)).toBe(1);
    expect(map.multiplierAt(1_000_000)).toBe(3);
    expect(map.visualDeltaUs(0, 3_000_000)).toBe(4_500_000);
    const depth = map.depthAt(2_500_000, 250_000, 3.2);
    expect(map.timeAtDepth(250_000, depth, 3.2)).toBe(2_500_000);
  });

  it("rejects non-positive chart multipliers and normalizes session speed", () => {
    const chart = createEmptyChart("minimal");
    chart.events.push({ id: "stop", type: "scroll-speed", timeUs: 500_000, multiplierMicro: 0 });
    expect(() => new VisualTimingMap(chart)).toThrow(/必须大于 0/);
    expect(normalizeTrackSpeed(0)).toBe(0.5);
    expect(normalizeTrackSpeed(10.8)).toBe(10);
    expect(normalizeTrackSpeed(2.06)).toBe(2.1);
    expect(normalizeTrackSpeed(Number.NaN)).toBe(2);
  });
});

describe("双层透视几何", () => {
  it("projects and unprojects the floor, side lanes, and SKY independently", () => {
    const layout = createPerspectiveLayout(1_000, 700);
    const depth = 0.4;
    const progress = progressAtDepth(depth);
    const groundY = yAt(layout, "ground", progress);
    const skyY = yAt(layout, "sky", progress);

    expect(skyY).toBeLessThan(groundY);
    expect(depthAtY(layout, "ground", groundY)).toBeCloseTo(depth, 8);
    expect(depthAtY(layout, "sky", skyY)).toBeCloseTo(depth, 8);
    const x = xAt(layout, 0.72, progress);
    expect(ratioAtX(layout, x, depth)).toBeCloseTo(0.72, 8);
    const sky = skyPoint(layout, 0.72, depth);
    const skyPosition = skyPositionAtScreen(layout, sky.x, sky.y);
    expect(skyPosition?.depth).toBeCloseTo(depth, 8);
    expect(skyPosition?.ratio).toBeCloseTo(0.72, 8);

    for (const [coordinate, expectedLane] of [[0.5, 0], [3.5, 3], [5.5, 5]] as const) {
      const point = groundLaneCoordinatePoint(layout, coordinate, depth);
      const position = groundPositionAtScreen(layout, point.x, point.y);
      expect(position?.depth).toBeCloseTo(depth, 8);
      expect(position?.lane).toBe(expectedLane);
      expect(laneAtX(layout, point.x, depth)).toBe(expectedLane);
    }
  });

  it("uses the confirmed composition and keeps SKY separate at the finite far end", () => {
    const layout = createPerspectiveLayout(1_600, 900);

    expect(layout.horizonY).toBeCloseTo(67.5, 8);
    expect(layout.groundJudgeY).toBeCloseTo(792, 8);
    expect(layout.skyJudgeY).toBeCloseTo(567, 8);
    expect(layout.groundJudgeY - layout.skyJudgeY).toBeCloseTo(225, 8);
    expect(layout.rightBottom - layout.leftBottom).toBeCloseTo(1_168, 8);
    expect(layout.rightTop - layout.leftTop).toBeCloseTo(224, 8);
    expect(layout.farSkyY).toBeCloseTo(24.36, 1);
    expect(layout.farGroundY - layout.farSkyY).toBeGreaterThan(40);
    expect(layout.skyLineLeft).toBeLessThan(0);
    expect(layout.skyLineRight).toBeGreaterThan(1_600);
  });

  it("raises and widens the side surfaces and preserves cross-lane folds", () => {
    const layout = createPerspectiveLayout(1_600, 900);
    const outer = groundBoundaryPoint(layout, 0, 0);
    const inner = groundBoundaryPoint(layout, 1, 0);
    const centralNext = groundBoundaryPoint(layout, 2, 0);
    const geometry = GAMEPLAY_TRACK_GEOMETRY;
    const sideWorldWidth = Math.hypot(
      geometry.sideOuterHalfWidth - geometry.groundHalfWidth,
      geometry.sideOuterHeight,
    );
    const centralWorldWidth = geometry.groundHalfWidth / 2;

    expect(sideWorldWidth).toBeGreaterThan(centralWorldWidth);
    expect(outer.y).toBeLessThan(inner.y);
    expect(inner.y).toBeCloseTo(centralNext.y, 8);
    const span = groundSpanPoints(layout, 0, 2, 0.3);
    expect(span).toHaveLength(3);
    expect(span[0].y).toBeLessThan(span[1].y);
    expect(span[1].y).toBeCloseTo(span[2].y, 8);
  });

  it("builds Flick sweeps toward a terminal bar at the chart coordinate", () => {
    const origin = { x: 400, y: 260 };
    const right = createFlickVisualShape(origin, 36, "right");
    const left = createFlickVisualShape(origin, 36, "left");

    expect(right.terminalCenter).toEqual(origin);
    expect(right.tail.x).toBeLessThan(origin.x);
    expect(left.tail.x).toBeGreaterThan(origin.x);
    expect(right.base[0].y).toBeCloseTo(right.base.at(-1)!.y, 8);
    expect(Math.abs(right.base[18].y - right.base[19].y)).toBeGreaterThan(10);
    expect(Math.min(...right.terminal.map((point) => point.y))).toBeLessThan(origin.y);
    expect(Math.max(...right.terminal.map((point) => point.y))).toBeGreaterThan(origin.y);
  });

  it("uses every Field segment when calculating its time range", () => {
    const field: SkyAreaGroup = {
      id: "field",
      type: "field",
      segments: [
        {
          id: "late",
          startUs: 2_000_000,
          endUs: 3_000_000,
          start: { center: { numerator: 1, denominator: 2 }, width: { numerator: 1, denominator: 4 } },
          end: { center: { numerator: 1, denominator: 2 }, width: { numerator: 1, denominator: 4 } },
          centerEasing: "linear",
          widthEasing: "linear",
        },
        {
          id: "early",
          startUs: 500_000,
          endUs: 1_000_000,
          start: { center: { numerator: 1, denominator: 2 }, width: { numerator: 1, denominator: 4 } },
          end: { center: { numerator: 1, denominator: 2 }, width: { numerator: 1, denominator: 4 } },
          centerEasing: "linear",
          widthEasing: "linear",
        },
      ],
    };

    expect(noteStartUs(field)).toBe(500_000);
    expect(noteEndUs(field)).toBe(3_000_000);
  });
});
