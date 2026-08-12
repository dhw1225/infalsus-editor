import { describe, expect, it } from "vitest";
import {
  createEmptyChart,
  createFlickVisualShape,
  createPerspectiveLayout,
  depthAtY,
  GAMEPLAY_TRACK_GEOMETRY,
  groundBoundaryPoint,
  groundLaneCoordinatePoint,
  groundLaneCoordinateWorldPoint,
  groundLaneTimePoint,
  groundPositionAtScreen,
  groundSpanPoints,
  groundTimePoint,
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
  type SkyAreaNote,
} from "../src/core";
import { PerspectiveSelectionRegistry } from "../src/components/perspective/perspectiveSelection";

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
  it("registers multiple screen polygons per object for marquee hit testing", () => {
    const registry = new PerspectiveSelectionRegistry();
    registry.register("split", [
      { x: 10, y: 10 },
      { x: 20, y: 10 },
      { x: 20, y: 20 },
      { x: 10, y: 20 },
    ]);
    registry.register("split", [
      { x: 80, y: 80 },
      { x: 90, y: 80 },
      { x: 90, y: 90 },
      { x: 80, y: 90 },
    ]);
    registry.register("outside", [
      { x: 30, y: 30 },
      { x: 40, y: 30 },
      { x: 40, y: 40 },
      { x: 30, y: 40 },
    ]);

    expect(registry.intersectingIds(["outside", "split"], {
      left: 75,
      top: 75,
      right: 95,
      bottom: 95,
    })).toEqual(["split"]);
  });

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

  it("uses one neutral vertical time anchor for all control-event markers", () => {
    const layout = createPerspectiveLayout(1_000, 700);
    const depth = 0.42;
    const timePoint = groundTimePoint(layout, depth);
    for (let lane = 0; lane < 6; lane += 1) {
      const lanePoint = groundLaneTimePoint(layout, lane, depth);
      expect(lanePoint.y).toBeCloseTo(timePoint.y, 8);
      expect(lanePoint.x).toBeCloseTo(
        groundLaneCoordinatePoint(layout, lane + 0.5, depth).x,
        8,
      );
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

  it("derives mirrored side lanes from one fixed world-space bank angle", () => {
    const geometry = GAMEPLAY_TRACK_GEOMETRY;
    const leftInner = groundLaneCoordinateWorldPoint(1);
    const leftOuter = groundLaneCoordinateWorldPoint(0);
    const rightInner = groundLaneCoordinateWorldPoint(5);
    const rightOuter = groundLaneCoordinateWorldPoint(6);
    const bankAngle = Math.atan2(
      leftOuter.height - leftInner.height,
      Math.abs(leftOuter.x - leftInner.x),
    ) * 180 / Math.PI;

    expect(bankAngle).toBeCloseTo(geometry.sideBankAngleDegrees, 10);
    expect(geometry.sideOuterHeight).toBeCloseTo(0.3275, 10);
    expect(leftOuter.height).toBeCloseTo(geometry.sideOuterHeight, 12);
    expect(rightOuter.height).toBeCloseTo(geometry.sideOuterHeight, 12);
    expect(leftInner).toEqual({ x: -geometry.groundHalfWidth, height: 0 });
    expect(rightInner).toEqual({ x: geometry.groundHalfWidth, height: 0 });

    for (const coordinate of [0, 0.2, 0.5, 0.8, 1]) {
      const left = groundLaneCoordinateWorldPoint(coordinate);
      const right = groundLaneCoordinateWorldPoint(6 - coordinate);
      expect(left.x).toBeCloseTo(-right.x, 12);
      expect(left.height).toBeCloseTo(right.height, 12);
    }
  });

  it("keeps the visible side-bank angle fixed across workspace sizes and depths", () => {
    for (const [width, height] of [
      [1_600, 900],
      [1_440, 807],
      [1_066, 628],
      [960, 468],
    ] as const) {
      const layout = createPerspectiveLayout(width, height);
      for (const depth of [0, 0.37, 0.82]) {
        const outer = groundBoundaryPoint(layout, 0, depth);
        const inner = groundBoundaryPoint(layout, 1, depth);
        const angle = Math.atan2(
          Math.abs(outer.y - inner.y),
          Math.abs(outer.x - inner.x),
        ) * 180 / Math.PI;
        expect(angle).toBeCloseTo(GAMEPLAY_TRACK_GEOMETRY.sideBankAngleDegrees, 8);
      }
    }
  });

  it("round-trips the same banked cross section across calibrated resize layouts", () => {
    for (const [width, height] of [[1_600, 900], [960, 640]] as const) {
      const layout = createPerspectiveLayout(width, height);
      const depth = 0.37;
      for (const coordinate of [0.18, 0.53, 0.82, 5.18, 5.47, 5.82]) {
        const point = groundLaneCoordinatePoint(layout, coordinate, depth);
        const mirrored = groundLaneCoordinatePoint(layout, 6 - coordinate, depth);
        const position = groundPositionAtScreen(layout, point.x, point.y);

        expect(point.x + mirrored.x).toBeCloseTo(layout.centerX * 2, 8);
        expect(point.y).toBeCloseTo(mirrored.y, 8);
        expect(position?.depth).toBeCloseTo(depth, 8);
        expect(position?.laneCoordinate).toBeCloseTo(coordinate, 8);
        expect(position?.surface).toBe(coordinate < 1 ? "left-side" : "right-side");
      }
    }
  });

  it("keeps mirrored Flick sweeps inside their chart span with angled terminals", () => {
    const leftEdge = { x: 360, y: 260 };
    const rightEdge = { x: 440, y: 260 };
    const right = createFlickVisualShape(leftEdge, rightEdge, "right");
    const left = createFlickVisualShape(leftEdge, rightEdge, "left");

    expect(right.terminalCenter).toEqual(rightEdge);
    expect(left.terminalCenter).toEqual(leftEdge);
    expect(right.tail.x).toBe(leftEdge.x);
    expect(left.tail.x).toBe(rightEdge.x);
    for (const shape of [right, left]) {
      const points = [...shape.base, ...shape.core, ...shape.terminal];
      expect(Math.min(...points.map((point) => point.x))).toBeGreaterThanOrEqual(leftEdge.x);
      expect(Math.max(...points.map((point) => point.x))).toBeLessThanOrEqual(rightEdge.x);
    }
    expect(right.terminal[1].x).not.toBe(right.terminal[2].x);
    expect(left.terminal[1].x).not.toBe(left.terminal[2].x);
    expect(right.terminal.map((point) => point.x)).toEqual(
      left.terminal.map((point) => 800 - point.x),
    );
  });

  it("uses every SkyArea segment when calculating its time range", () => {
    const skyArea: SkyAreaNote = {
      id: "field",
      type: "field",
      segments: [
        {
          id: "late",
          startUs: 2_000_000,
          endUs: 3_000_000,
          start: { center: { numerator: 1, denominator: 2 }, width: { numerator: 1, denominator: 4 } },
          end: { center: { numerator: 1, denominator: 2 }, width: { numerator: 1, denominator: 4 } },
          leftEasing: "linear",
          rightEasing: "linear",
        },
        {
          id: "early",
          startUs: 500_000,
          endUs: 1_000_000,
          start: { center: { numerator: 1, denominator: 2 }, width: { numerator: 1, denominator: 4 } },
          end: { center: { numerator: 1, denominator: 2 }, width: { numerator: 1, denominator: 4 } },
          leftEasing: "linear",
          rightEasing: "linear",
        },
      ],
    };

    expect(noteStartUs(skyArea)).toBe(500_000);
    expect(noteEndUs(skyArea)).toBe(3_000_000);
  });
});
