import { describe, expect, it } from "vitest";
import {
  createEmptyChart,
  createFlickVisualShape,
  createPerspectiveLayout,
  depthAtY,
  groundLaneEdges,
  projectGamePoint,
  cameraFocalPixels,
  effectiveVerticalFovDegrees,
  screenRay,
  projectSurface,
  horizontalQuad,
  sideCrossSection,
  staticPlayfieldSurfaces,
  depthToWorldZ,
  PLAYFIELD,
  groundLaneCoordinatePoint,
  groundLaneTimePoint,
  groundPositionAtScreen,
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

  it("uses Horizontal Gate Fit instead of the serialized sensor FOV", () => {
    const wide = { x: 0, y: 0, width: 1920, height: 1080 };
    const sensorAspect = { x: 0, y: 0, width: 1620, height: 1080 };
    expect(cameraFocalPixels(wide)).toBeCloseTo(1108.5125732421875, 8);
    expect(effectiveVerticalFovDegrees(wide)).toBeCloseTo(51.94506284, 7);
    expect(effectiveVerticalFovDegrees(sensorAspect)).toBeCloseTo(60, 5);
    const offset = { x: 75, y: 120, width: 960, height: 540 };
    const centerRay = screenRay(offset, 75 + 480, 120 + 270);
    expect(centerRay.direction.x).toBe(0);
    expect(centerRay.direction.y).toBeCloseTo(-0.411991449966, 8);
    expect(centerRay.direction.z).toBeCloseTo(0.911187711262, 8);
    expect(effectiveVerticalFovDegrees(offset)).toBeCloseTo(effectiveVerticalFovDegrees(wide), 12);
    const sky = projectGamePoint(wide, { x: 0.002000305, y: 0.469809979, z: -1.499999046 });
    expect(sky.x).toBeCloseTo(961.5619, 3);
    expect(sky.y).toBeCloseTo(688.2808, 3);
  });

  it("matches independent physical-camera reference coordinates within 0.1 pixels", () => {
    const viewport = createPerspectiveLayout(1920, 1080).viewport;
    for (const [x, y, z, u, v] of [
      [0.002000305, 0, -1.499999046, 961.3745, 964.6455],
      [0.002000305, 0, 9.411811829, 960.1919, 168.0391],
      [0.002000305, 0, 18.681812286, 960.1109, 113.4592],
      [-0.976317137, 0.167085663, 21.411813453, 911.7308, 96.3382],
      [0.980641663, 0.167212660, 21.411811786, 1008.4831, 96.3315],
      [-0.807999697, 0, 9.411811829, 882.4919, 168.0391],
      [0.812000307, 0, 9.411811829, 1037.8919, 168.0391],
    ]) {
      const actual = projectGamePoint(viewport, { x, y, z });
      expect(Math.abs(actual.x - u)).toBeLessThan(0.1);
      expect(Math.abs(actual.y - v)).toBeLessThan(0.1);
    }
  });

  it("contains a 16:9 frame without distorting camera composition", () => {
    for (const [width, height] of [[1600, 900], [1440, 807], [1066, 628], [960, 468], [960, 640]]) {
      const layout = createPerspectiveLayout(width, height);
      const v = layout.viewport;
      expect(v.width / v.height).toBeCloseTo(16 / 9, 12);
      expect(v.x * 2 + v.width).toBeCloseTo(width, 12);
      expect(v.y * 2 + v.height).toBeCloseTo(height, 12);
      const actual = projectGamePoint(v, { x: 0.002000305, y: 0, z: -1.499999046 });
      expect(Math.abs((actual.y - v.y) / layout.gameplayScale - 964.6455)).toBeLessThan(0.1);
      if (v.y > 1) expect(groundPositionAtScreen(layout, width / 2, 0)).toBeUndefined();
      if (v.x > 1) expect(skyPositionAtScreen(layout, 0, height / 2)).toBeUndefined();
    }
  });

  it("retains independent 0.45-unit side strips and their gaps from the floor", () => {
    const layout = createPerspectiveLayout(1920, 1080);
    for (const lane of [0, 5] as const) {
      const a = sideCrossSection(lane, 0, 0);
      const b = sideCrossSection(lane, 1, 0);
      expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeCloseTo(0.45, 12);
    }
    const [leftOuter, leftInner] = groundLaneEdges(layout, 0, 0.3);
    const [floorLeft] = groundLaneEdges(layout, 1, 0.3);
    expect(leftInner.x).toBeLessThan(floorLeft.x);
    expect(leftOuter.y).toBeLessThan(leftInner.y);
    expect(PLAYFIELD.leftSide.x).not.toBe(-PLAYFIELD.rightSide.x);
  });

  it("derives different near and far screen slopes from the camera", () => {
    const angles: number[] = [];
    for (const depth of [0, 0.37, 1]) {
      const layout = createPerspectiveLayout(1920, 1080);
      const [outer, inner] = groundLaneEdges(layout, 0, depth);
      angles.push(Math.atan2(Math.abs(outer.y - inner.y), Math.abs(outer.x - inner.x)) * 180 / Math.PI);
    }
    expect(angles[0]).toBeGreaterThan(31);
    expect(angles[0]).toBeLessThan(33);
    expect(angles[1]).toBeGreaterThan(angles[0]);
    expect(angles[2]).toBeGreaterThan(45);
    expect(angles[2]).toBeLessThan(47);
  });

  it("round-trips each lane and SKY across depth, resize and boundary contact", () => {
    for (const [width, height] of [[1600, 900], [960, 640], [1440, 807]]) {
      const layout = createPerspectiveLayout(width, height);
      for (const depth of [0, 0.01, 0.37, 1]) {
        for (const coordinate of [0.18, 0.82, 1.5, 2.5, 3.5, 4.5, 5.18, 5.82]) {
          const point = groundLaneCoordinatePoint(layout, coordinate, depth);
          const position = groundPositionAtScreen(layout, point.x, point.y);
          expect(position?.depth).toBeCloseTo(depth, 8);
          expect(position?.laneCoordinate).toBeCloseTo(coordinate, 8);
        }
        for (const ratio of [0, 0.25, 0.5, 1]) {
          const point = skyPoint(layout, ratio, depth);
          const position = skyPositionAtScreen(layout, point.x, point.y);
          expect(position?.depth).toBeCloseTo(depth, 8);
          expect(position?.ratio).toBeCloseTo(ratio, 8);
        }
      }
    }
  });

  it("clips camera planes before projection while preserving interpolated UVs", () => {
    const v = createPerspectiveLayout(1920, 1080).viewport;
    const polygon = projectSurface(v, horizontalQuad(-0.8, 0.8, 0, -4, 3));
    expect(polygon.length).toBe(4);
    expect(polygon.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y) && p.cameraDepth >= PLAYFIELD.near - 1e-10)).toBe(true);
    expect(polygon.some((p) => p.v > 0 && p.v < 1)).toBe(true);
    expect(projectSurface(v, horizontalQuad(-1, 1, 0, -10, -9))).toEqual([]);
    expect(projectSurface(v, horizontalQuad(-1, 1, 0, 2000, 2001))).toEqual([]);
  });

  it("keeps static mesh length separate from the runtime motion endpoint", () => {
    expect(depthToWorldZ(0)).toBe(-1.499999046);
    expect(depthToWorldZ(1)).toBeCloseTo(18.681812286, 8);
    expect(PLAYFIELD.staticEndZ - PLAYFIELD.staticStartZ).toBeCloseTo(24, 5);
    expect(PLAYFIELD.staticEndZ).toBeGreaterThan(depthToWorldZ(1));
    const surfaces = staticPlayfieldSurfaces();
    expect(surfaces.filter((s) => s.kind === "floor")).toHaveLength(4);
    expect(surfaces.filter((s) => s.kind === "frame")).toHaveLength(5);
    expect(surfaces.find((s) => s.id === "left-wall")?.vertices[0].x).toBeCloseTo(-1.066446408, 8);
    expect(surfaces.find((s) => s.id === "right-wall")?.vertices[0].z).toBeCloseTo(-2.678636512, 8);
  });

  it("keeps mirrored Flick timing anchors while short tails retain their visual extent", () => {
    const leftEdge = { x: 360, y: 260 };
    const rightEdge = { x: 440, y: 260 };
    const right = createFlickVisualShape(leftEdge, rightEdge, "right");
    const left = createFlickVisualShape(leftEdge, rightEdge, "left");

    expect(right.terminalCenter).toEqual(rightEdge);
    expect(left.terminalCenter).toEqual(leftEdge);
    expect(right.tail.x).toBe(leftEdge.x);
    expect(left.tail.x).toBe(rightEdge.x);
    for (const shape of [right, left]) {
      const points = [...shape.base, ...shape.core];
      const span = Math.max(...points.map(point => point.x)) - Math.min(...points.map(point => point.x));
      expect(span).toBeGreaterThan(rightEdge.x - leftEdge.x);
    }
    expect(right.terminal[1].x).not.toBe(right.terminal[2].x);
    expect(Math.max(...right.terminal.map(point => point.x))).toBe(rightEdge.x);
    expect(Math.min(...left.terminal.map(point => point.x))).toBe(leftEdge.x);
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
