import {
  PLAYFIELD, cameraDepth, depthToWorldZ, fitPlayfieldViewport, intersectPlayfieldPlane,
  projectGamePoint, sideCrossSection, viewportContains, worldZToDepth,
  type PlayfieldViewport, type Vec3,
} from "./playfieldGeometry";
export * from "./playfieldGeometry";

export type PerspectiveLayer = "ground" | "sky";
export type GroundSurface = "left-side" | "ground" | "right-side";
export interface PerspectivePoint { x: number; y: number }
export interface WorldCrossSectionPoint { x: number; height: number }
export interface PerspectiveLayout {
  width: number; height: number; viewport: PlayfieldViewport; gameplayScale: number;
  centerX: number; groundJudgeY: number; skyJudgeY: number;
  farGroundY: number; farSkyY: number; horizonY: number;
  leftBottom: number; rightBottom: number; leftTop: number; rightTop: number;
  skyLineLeft: number; skyLineRight: number;
}
export interface GroundScreenPosition { depth: number; lane: number; laneCoordinate: number; surface: GroundSurface }
export interface SkyScreenPosition { depth: number; ratio: number }
export interface FlickVisualShape {
  base: PerspectivePoint[]; core: PerspectivePoint[]; terminal: PerspectivePoint[];
  tail: PerspectivePoint; terminalCenter: PerspectivePoint;
}

/** World dimensions only: a projected side slope must never be fixed in pixels. */
export const GAMEPLAY_TRACK_GEOMETRY = {
  groundHalfWidth: 0.8,
  sideOuterHalfWidth: PLAYFIELD.rightSide.x + PLAYFIELD.sideWidth / (2 * Math.SQRT2),
  sideOuterHeight: PLAYFIELD.rightSide.y + PLAYFIELD.sideWidth / (2 * Math.SQRT2),
  skyHalfWidth: (PLAYFIELD.skyRight - PLAYFIELD.skyLeft) / 2,
  skyHeight: PLAYFIELD.skyHeight, skyJudgementHalfWidth: 1.5,
} as const;
const EPSILON = 1e-7;
function clamp(value: number, min: number, max: number): number { return Math.min(max, Math.max(min, value)); }

export function createPerspectiveLayout(width: number, height: number): PerspectiveLayout {
  const viewport = fitPlayfieldViewport(width, height);
  const at = (x: number, y: number, depth: number) => projectGamePoint(viewport, { x, y, z: depthToWorldZ(depth) });
  return {
    width: Math.max(1, width), height: Math.max(1, height), viewport, gameplayScale: viewport.height / 1080,
    centerX: viewport.x + viewport.width / 2,
    groundJudgeY: at(PLAYFIELD.judgeX, 0, 0).y,
    skyJudgeY: at(PLAYFIELD.judgeX, PLAYFIELD.skyHeight, 0).y,
    farGroundY: at(PLAYFIELD.judgeX, 0, 1).y,
    farSkyY: at(PLAYFIELD.judgeX, PLAYFIELD.skyHeight, 1).y,
    horizonY: at(PLAYFIELD.judgeX, 0, 1).y,
    leftBottom: at(-0.8, 0, 0).x, rightBottom: at(0.8, 0, 0).x,
    leftTop: at(-0.8, 0, 1).x, rightTop: at(0.8, 0, 1).x,
    skyLineLeft: at(PLAYFIELD.judgeX - 1.5, PLAYFIELD.skyHeight, 0).x,
    skyLineRight: at(PLAYFIELD.judgeX + 1.5, PLAYFIELD.skyHeight, 0).x,
  };
}

export function progressAtDepth(depth: number): number { return 1 - clamp(depth, 0, 1); }
export function projectTrackPoint(layout: PerspectiveLayout, point: WorldCrossSectionPoint, depth: number): PerspectivePoint {
  return projectGamePoint(layout.viewport, { x: point.x, y: point.height, z: depthToWorldZ(depth) });
}

/** A particular lane's edges are independent from those of its neighbor. */
export function groundLanePoint(layout: PerspectiveLayout, lane: number, fraction: number, depth: number): PerspectivePoint {
  const z = depthToWorldZ(depth);
  return projectGamePoint(layout.viewport, lane === 0 || lane === 5
    ? sideCrossSection(lane, fraction, z)
    : { x: -0.8 + (lane - 1 + fraction) * 0.4, y: PLAYFIELD.floorHeight, z });
}

export function groundLaneEdges(layout: PerspectiveLayout, lane: number, depth: number): [PerspectivePoint, PerspectivePoint] {
  return [groundLanePoint(layout, lane, 0, depth), groundLanePoint(layout, lane, 1, depth)];
}

export function groundLaneCoordinateWorldPoint(coordinate: number): WorldCrossSectionPoint {
  const value = clamp(coordinate, 0, 6);
  const point = value < 1 ? sideCrossSection(0, value, 0)
    : value > 5 ? sideCrossSection(5, value - 5, 0)
      : { x: -0.8 + (value - 1) * 0.4, y: PLAYFIELD.floorHeight };
  return { x: point.x, height: point.y };
}
export function groundBoundaryWorldPoint(boundary: number): WorldCrossSectionPoint {
  return groundLaneCoordinateWorldPoint(clamp(Math.round(boundary), 0, 6));
}
export function groundLaneCoordinatePoint(layout: PerspectiveLayout, coordinate: number, depth: number): PerspectivePoint {
  return projectTrackPoint(layout, groundLaneCoordinateWorldPoint(coordinate), depth);
}
/** Compatibility anchors: use groundLaneEdges for actual surface geometry. */
export function groundBoundaryPoint(layout: PerspectiveLayout, boundary: number, depth: number): PerspectivePoint {
  return groundLaneCoordinatePoint(layout, clamp(Math.round(boundary), 0, 6), depth);
}
export function groundTimePoint(layout: PerspectiveLayout, depth: number): PerspectivePoint {
  return projectTrackPoint(layout, { x: PLAYFIELD.judgeX, height: 0 }, depth);
}
export function groundLaneTimePoint(layout: PerspectiveLayout, lane: number, depth: number): PerspectivePoint {
  return { x: groundLanePoint(layout, Math.round(lane), 0.5, depth).x, y: groundTimePoint(layout, depth).y };
}

/** Pass a far depth to close the band in the same buffer, preserving the two edges of each lane. */
export function groundSpanPoints(
  layout: PerspectiveLayout, laneStart: number, laneSpan: number, depth: number, farDepth?: number,
): PerspectivePoint[] {
  const start = clamp(laneStart, 0, 5.999999);
  const end = clamp(laneStart + laneSpan, start, 6);
  const first = Math.floor(start);
  const limit = Math.ceil(end);
  if (!(limit > first)) return [];
  const points = new Array<PerspectivePoint>((limit - first) * (farDepth === undefined ? 2 : 4));
  let front = 0;
  let back = points.length;
  for (let lane = first; lane < limit; lane++) {
    const left = Math.max(0, start - lane);
    const right = Math.min(1, end - lane);
    points[front++] = groundLanePoint(layout, lane, left, depth);
    points[front++] = groundLanePoint(layout, lane, right, depth);
    if (farDepth !== undefined) {
      points[--back] = groundLanePoint(layout, lane, left, farDepth);
      points[--back] = groundLanePoint(layout, lane, right, farDepth);
    }
  }
  return points;
}
export function skyPoint(layout: PerspectiveLayout, ratio: number, depth: number): PerspectivePoint {
  return projectTrackPoint(layout, { x: PLAYFIELD.skyLeft + clamp(ratio, 0, 1) * (PLAYFIELD.skyRight - PLAYFIELD.skyLeft), height: PLAYFIELD.skyHeight }, depth);
}
export function skyJudgementPoint(layout: PerspectiveLayout, ratio: number, depth = 0): PerspectivePoint {
  return projectTrackPoint(layout, { x: PLAYFIELD.judgeX + (clamp(ratio, 0, 1) - 0.5) * 3, height: PLAYFIELD.skyHeight }, depth);
}
export function noteVisualScale(layout: PerspectiveLayout, depth: number, layer: PerspectiveLayer): number {
  const y = layer === "sky" ? PLAYFIELD.skyHeight : PLAYFIELD.noteHeight;
  const near = cameraDepth({ x: 0, y, z: PLAYFIELD.judgeZ });
  return layout.gameplayScale * near / cameraDepth({ x: 0, y, z: depthToWorldZ(depth) });
}

export function createFlickVisualShape(
  left: PerspectivePoint,
  right: PerspectivePoint,
  direction: "left" | "right",
  visualScale = 1,
  dimensions?: { capWidth: number; capHeight: number; backingHeight: number; minimumBackingWidth: number },
): FlickVisualShape {
  const span = Math.max(0, right.x - left.x);
  const scale = Math.max(0, Number.isFinite(visualScale) ? visualScale : 0);
  const sign = direction === "left" ? -1 : 1;
  const tail = direction === "left" ? right : left;
  const terminalCenter = direction === "left" ? left : right;
  // The solid cap keeps its own dimensions even when backing width approaches zero.
  // These default screen dimensions are for compact markers; the scene supplies
  // dimensions projected from the measured world-space profile below.
  const height = dimensions?.capHeight ?? 104 * scale;
  const backingHeight = dimensions?.backingHeight ?? 95 * scale;
  const barWidth = dimensions?.capWidth ?? 50 * scale;
  const visualSpan = Math.max(span, dimensions?.minimumBackingWidth ?? 170 * scale);
  const point = (distance: number, rise: number): PerspectivePoint => {
    const progress = span > 0 ? distance / span : 0;
    return {
      x: tail.x + sign * distance,
      y: tail.y + (terminalCenter.y - tail.y) * progress - rise,
    };
  };
  const visualStart = span - visualSpan;
  const shoulder = span - barWidth * 0.6;
  // Both directions stand above SKY; direction mirrors X, never height.
  const base = Array.from({ length: 9 }, (_, index) => {
    const t = index / 8;
    return point(visualStart + (shoulder - visualStart) * t, backingHeight * (0.04 * t + 0.96 * t * t));
  });
  base.push(point(shoulder, 0), point(visualStart, 0));
  const coreThickness = Math.min(2.8 * scale, height * 0.1);
  const core = [
    point(visualStart, 0), point(shoulder, 0),
    point(shoulder, coreThickness), point(visualStart, 0),
  ];
  const chamfer = Math.min(barWidth * 0.16, height * 0.18);
  const terminal = [
    point(span - barWidth + chamfer, 0),
    point(span - chamfer, 0),
    point(span, chamfer),
    point(span, height - chamfer),
    point(span - chamfer, height),
    point(span - barWidth + chamfer, height),
    point(span - barWidth, height - chamfer),
    point(span - barWidth, chamfer),
  ];
  return { base, core, terminal, tail: { ...tail }, terminalCenter: { ...terminalCenter } };
}

/** Research-informed height plus editorial width/tail adjustments; see docs/note-appearance.md. */
export const FLICK_WORLD_PROFILE = Object.freeze({
  // Native height, but an independently narrowed cap and exposed short tail:
  // the native 0.232-wide solid block relies on artwork we do not reproduce.
  capWidth: 0.065, capHeight: 0.160, backingHeight: 0.146, minimumBackingWidth: 0.24,
});

export function createPerspectiveFlickShape(
  layout: PerspectiveLayout, leftRatio: number, rightRatio: number,
  depth: number, direction: "left" | "right",
): FlickVisualShape {
  const z = depthToWorldZ(depth);
  const project = (x: number, rise: number) => projectGamePoint(layout.viewport, {
    x, y: PLAYFIELD.skyHeight + rise, z,
  });
  const origin = project(0, 0);
  const capWidth = project(FLICK_WORLD_PROFILE.capWidth / 2, FLICK_WORLD_PROFILE.capHeight / 2).x
    - project(-FLICK_WORLD_PROFILE.capWidth / 2, FLICK_WORLD_PROFILE.capHeight / 2).x;
  return createFlickVisualShape(
    skyPoint(layout, leftRatio, depth), skyPoint(layout, rightRatio, depth), direction,
    noteVisualScale(layout, depth, "sky"), {
      capWidth,
      minimumBackingWidth: project(FLICK_WORLD_PROFILE.minimumBackingWidth, 0).x - origin.x,
      capHeight: origin.y - project(0, FLICK_WORLD_PROFILE.capHeight).y,
      backingHeight: origin.y - project(0, FLICK_WORLD_PROFILE.backingHeight).y,
    },
  );
}

function validHit(layout: PerspectiveLayout, screenX: number, screenY: number, point?: Vec3): point is Vec3 {
  if (!point || !viewportContains(layout.viewport, screenX, screenY)) return false;
  const depth = worldZToDepth(point.z);
  return depth >= -EPSILON && depth <= 1 + EPSILON;
}

export function groundPositionAtScreen(layout: PerspectiveLayout, screenX: number, screenY: number): GroundScreenPosition | undefined {
  for (const lane of [0, 1, 2, 3, 4, 5]) {
    const side = lane === 0 || lane === 5;
    const center = lane === 0 ? PLAYFIELD.leftSide : PLAYFIELD.rightSide;
    const slope = side ? (lane === 0 ? -1 : 1) : 0;
    const intercept = side ? center.y - slope * center.x : PLAYFIELD.floorHeight;
    const point = intersectPlayfieldPlane(layout.viewport, screenX, screenY, slope, intercept);
    if (!validHit(layout, screenX, screenY, point)) continue;
    const minimum = side ? center.x - PLAYFIELD.sideWidth / (2 * Math.SQRT2) : -0.8 + (lane - 1) * 0.4;
    const width = side ? PLAYFIELD.sideWidth / Math.SQRT2 : 0.4;
    const fraction = (point.x - minimum) / width;
    if (fraction < -EPSILON || fraction > 1 + EPSILON) continue;
    return { depth: clamp(worldZToDepth(point.z), 0, 1), lane, laneCoordinate: lane + clamp(fraction, 0, 1), surface: lane === 0 ? "left-side" : lane === 5 ? "right-side" : "ground" };
  }
  return undefined;
}

export function skyPositionAtScreen(layout: PerspectiveLayout, screenX: number, screenY: number): SkyScreenPosition | undefined {
  const point = intersectPlayfieldPlane(layout.viewport, screenX, screenY, 0, PLAYFIELD.skyHeight);
  if (!validHit(layout, screenX, screenY, point)) return undefined;
  const ratio = (point.x - PLAYFIELD.skyLeft) / (PLAYFIELD.skyRight - PLAYFIELD.skyLeft);
  return ratio >= -EPSILON && ratio <= 1 + EPSILON ? { depth: clamp(worldZToDepth(point.z), 0, 1), ratio: clamp(ratio, 0, 1) } : undefined;
}
export function leftAt(layout: PerspectiveLayout, progress: number): number { return groundBoundaryPoint(layout, 1, 1 - progress).x; }
export function rightAt(layout: PerspectiveLayout, progress: number): number { return groundBoundaryPoint(layout, 5, 1 - progress).x; }
export function xAt(layout: PerspectiveLayout, ratio: number, progress: number): number { return skyPoint(layout, ratio, 1 - progress).x; }
export function yAt(layout: PerspectiveLayout, layer: PerspectiveLayer, progress: number): number {
  return layer === "sky" ? skyPoint(layout, 0.5, 1 - progress).y : groundTimePoint(layout, 1 - progress).y;
}
export function depthAtY(layout: PerspectiveLayout, layer: PerspectiveLayer, y: number): number | undefined {
  const point = intersectPlayfieldPlane(layout.viewport, layout.centerX, y, 0, layer === "sky" ? PLAYFIELD.skyHeight : 0);
  if (!point) return undefined;
  const depth = worldZToDepth(point.z);
  return depth >= -EPSILON && depth <= 1 + EPSILON ? clamp(depth, 0, 1) : undefined;
}
export function ratioAtX(layout: PerspectiveLayout, x: number, depth: number): number | undefined {
  const left = skyPoint(layout, 0, depth).x;
  const right = skyPoint(layout, 1, depth).x;
  return x < left || x > right ? undefined : (x - left) / (right - left);
}
export function laneAtX(layout: PerspectiveLayout, x: number, depth: number): number | undefined {
  for (let lane = 0; lane < 6; lane += 1) {
    const [left, right] = groundLaneEdges(layout, lane, depth);
    if (x >= left.x - EPSILON && x <= right.x + EPSILON) return lane;
  }
  return undefined;
}
