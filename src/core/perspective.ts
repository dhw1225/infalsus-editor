export type PerspectiveLayer = "ground" | "sky";
export type GroundSurface = "left-side" | "ground" | "right-side";

export interface PerspectivePoint {
  x: number;
  y: number;
}

export interface WorldCrossSectionPoint {
  x: number;
  height: number;
}

export interface PerspectiveLayout {
  width: number;
  height: number;
  centerX: number;
  groundJudgeY: number;
  skyJudgeY: number;
  farGroundY: number;
  farSkyY: number;
  horizonY: number;
  horizontalScaleNear: number;
  verticalScaleNear: number;
  perspectiveStrength: number;
  groundProjectionOriginY: number;
  leftBottom: number;
  rightBottom: number;
  leftTop: number;
  rightTop: number;
  skyLineLeft: number;
  skyLineRight: number;
}

export interface GroundScreenPosition {
  depth: number;
  lane: number;
  laneCoordinate: number;
  surface: GroundSurface;
}

export interface SkyScreenPosition {
  depth: number;
  ratio: number;
}

export interface FlickVisualShape {
  base: PerspectivePoint[];
  core: PerspectivePoint[];
  terminal: PerspectivePoint[];
  tail: PerspectivePoint;
  terminalCenter: PerspectivePoint;
}

/**
 * Locally measured scene-space cross section. These are numeric calibration
 * facts only; the editor does not ship any official mesh or texture data.
 */
export const GAMEPLAY_TRACK_GEOMETRY = {
  groundHalfWidth: 0.8117,
  sideOuterHalfWidth: 1.1361,
  sideOuterHeight: 0.3275,
  skyHalfWidth: 0.8116,
  skyHeight: 0.4698,
  skyJudgementHalfWidth: 1.5,
} as const;

/** Fixed, centred gameplay composition measured at 1600 x 900. */
export const GAMEPLAY_LAYOUT_RATIOS = {
  groundJudgeY: 0.88,
  skyJudgeY: 0.63,
  farGroundY: 0.075,
  groundLeft: 0.135,
  groundRight: 0.865,
  farGroundLeft: 0.43,
  farGroundRight: 0.57,
} as const;

const EPSILON = 1e-7;

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

function projectionScale(layout: PerspectiveLayout, depth: number): number {
  return 1 / (1 + layout.perspectiveStrength * clamp(depth, 0, 1));
}

function surfaceEquation(surface: GroundSurface | "sky"): {
  slope: number;
  intercept: number;
  minimumX: number;
  maximumX: number;
} {
  const geometry = GAMEPLAY_TRACK_GEOMETRY;
  const sideWidth = geometry.sideOuterHalfWidth - geometry.groundHalfWidth;
  if (surface === "left-side") {
    const slope = -geometry.sideOuterHeight / sideWidth;
    return {
      slope,
      intercept: slope * geometry.groundHalfWidth,
      minimumX: -geometry.sideOuterHalfWidth,
      maximumX: -geometry.groundHalfWidth,
    };
  }
  if (surface === "right-side") {
    const slope = geometry.sideOuterHeight / sideWidth;
    return {
      slope,
      intercept: -slope * geometry.groundHalfWidth,
      minimumX: geometry.groundHalfWidth,
      maximumX: geometry.sideOuterHalfWidth,
    };
  }
  if (surface === "sky") {
    return {
      slope: 0,
      intercept: geometry.skyHeight,
      minimumX: -geometry.skyHalfWidth,
      maximumX: geometry.skyHalfWidth,
    };
  }
  return {
    slope: 0,
    intercept: 0,
    minimumX: -geometry.groundHalfWidth,
    maximumX: geometry.groundHalfWidth,
  };
}

export function createPerspectiveLayout(width: number, height: number): PerspectiveLayout {
  const safeWidth = Math.max(1, width);
  const safeHeight = Math.max(1, height);
  const geometry = GAMEPLAY_TRACK_GEOMETRY;
  const nearGroundWidth = safeWidth
    * (GAMEPLAY_LAYOUT_RATIOS.groundRight - GAMEPLAY_LAYOUT_RATIOS.groundLeft);
  const farGroundWidth = safeWidth
    * (GAMEPLAY_LAYOUT_RATIOS.farGroundRight - GAMEPLAY_LAYOUT_RATIOS.farGroundLeft);
  const horizontalScaleNear = nearGroundWidth / (geometry.groundHalfWidth * 2);
  const horizontalScaleFar = farGroundWidth / (geometry.groundHalfWidth * 2);
  const perspectiveStrength = horizontalScaleNear / horizontalScaleFar - 1;
  const groundJudgeY = safeHeight * GAMEPLAY_LAYOUT_RATIOS.groundJudgeY;
  const skyJudgeY = safeHeight * GAMEPLAY_LAYOUT_RATIOS.skyJudgeY;
  const farGroundY = safeHeight * GAMEPLAY_LAYOUT_RATIOS.farGroundY;
  const verticalScaleNear = (groundJudgeY - skyJudgeY) / geometry.skyHeight;
  const groundProjectionOriginY = (
    farGroundY * (1 + perspectiveStrength) - groundJudgeY
  ) / perspectiveStrength;
  const centerX = safeWidth / 2;
  const farScale = 1 / (1 + perspectiveStrength);
  const farSkyY = groundProjectionOriginY
    + (groundJudgeY - groundProjectionOriginY - geometry.skyHeight * verticalScaleNear) * farScale;
  const leftBottom = centerX - geometry.groundHalfWidth * horizontalScaleNear;
  const rightBottom = centerX + geometry.groundHalfWidth * horizontalScaleNear;
  const leftTop = centerX - geometry.groundHalfWidth * horizontalScaleNear * farScale;
  const rightTop = centerX + geometry.groundHalfWidth * horizontalScaleNear * farScale;
  const skyLineLeft = centerX - geometry.skyJudgementHalfWidth * horizontalScaleNear;
  const skyLineRight = centerX + geometry.skyJudgementHalfWidth * horizontalScaleNear;

  return {
    width: safeWidth,
    height: safeHeight,
    centerX,
    groundJudgeY,
    skyJudgeY,
    farGroundY,
    farSkyY,
    horizonY: farGroundY,
    horizontalScaleNear,
    verticalScaleNear,
    perspectiveStrength,
    groundProjectionOriginY,
    leftBottom,
    rightBottom,
    leftTop,
    rightTop,
    skyLineLeft,
    skyLineRight,
  };
}

export function progressAtDepth(depth: number): number {
  return 1 - clamp(depth, 0, 1);
}

/** Projects a calibrated world-space cross-section point at normalized depth. */
export function projectTrackPoint(
  layout: PerspectiveLayout,
  point: WorldCrossSectionPoint,
  depth: number,
): PerspectivePoint {
  const scale = projectionScale(layout, depth);
  return {
    x: layout.centerX + point.x * layout.horizontalScaleNear * scale,
    y: layout.groundProjectionOriginY + (
      layout.groundJudgeY - layout.groundProjectionOriginY
      - point.height * layout.verticalScaleNear
    ) * scale,
  };
}

export function groundBoundaryWorldPoint(boundary: number): WorldCrossSectionPoint {
  const geometry = GAMEPLAY_TRACK_GEOMETRY;
  const index = clamp(Math.round(boundary), 0, 6);
  if (index === 0) return { x: -geometry.sideOuterHalfWidth, height: geometry.sideOuterHeight };
  if (index === 6) return { x: geometry.sideOuterHalfWidth, height: geometry.sideOuterHeight };
  return {
    x: -geometry.groundHalfWidth + (index - 1) * geometry.groundHalfWidth / 2,
    height: 0,
  };
}

export function groundBoundaryPoint(
  layout: PerspectiveLayout,
  boundary: number,
  depth: number,
): PerspectivePoint {
  return projectTrackPoint(layout, groundBoundaryWorldPoint(boundary), depth);
}

export function groundLaneCoordinatePoint(
  layout: PerspectiveLayout,
  coordinate: number,
  depth: number,
): PerspectivePoint {
  const value = clamp(coordinate, 0, 6);
  const lane = Math.min(5, Math.floor(value));
  const fraction = value >= 6 ? 1 : value - lane;
  const start = groundBoundaryWorldPoint(lane);
  const end = groundBoundaryWorldPoint(lane + 1);
  return projectTrackPoint(layout, {
    x: start.x + (end.x - start.x) * fraction,
    height: start.height + (end.height - start.height) * fraction,
  }, depth);
}

/** A neutral GROUND-plane anchor used to compare exact event times on screen. */
export function groundTimePoint(
  layout: PerspectiveLayout,
  depth: number,
): PerspectivePoint {
  return projectTrackPoint(layout, { x: 0, height: 0 }, depth);
}

/** Keeps a lane event's horizontal target while sharing the neutral time baseline. */
export function groundLaneTimePoint(
  layout: PerspectiveLayout,
  lane: number,
  depth: number,
): PerspectivePoint {
  const lanePoint = groundLaneCoordinatePoint(layout, Math.round(lane) + 0.5, depth);
  return { x: lanePoint.x, y: groundTimePoint(layout, depth).y };
}

export function groundSpanPoints(
  layout: PerspectiveLayout,
  laneStart: number,
  laneSpan: number,
  depth: number,
): PerspectivePoint[] {
  const start = clamp(Math.round(laneStart), 0, 5);
  const end = clamp(Math.round(laneStart + laneSpan), start + 1, 6);
  const points: PerspectivePoint[] = [];
  for (let boundary = start; boundary <= end; boundary += 1) {
    points.push(groundBoundaryPoint(layout, boundary, depth));
  }
  return points;
}

export function skyPoint(
  layout: PerspectiveLayout,
  ratio: number,
  depth: number,
): PerspectivePoint {
  const geometry = GAMEPLAY_TRACK_GEOMETRY;
  return projectTrackPoint(layout, {
    x: -geometry.skyHalfWidth + clamp(ratio, 0, 1) * geometry.skyHalfWidth * 2,
    height: geometry.skyHeight,
  }, depth);
}

export function skyJudgementPoint(
  layout: PerspectiveLayout,
  ratio: number,
  depth = 0,
): PerspectivePoint {
  const geometry = GAMEPLAY_TRACK_GEOMETRY;
  return projectTrackPoint(layout, {
    x: -geometry.skyJudgementHalfWidth
      + clamp(ratio, 0, 1) * geometry.skyJudgementHalfWidth * 2,
    height: geometry.skyHeight,
  }, depth);
}

/**
 * Builds an original vector approximation of the game's three-part Flick
 * silhouette: a tapered sweep, a narrow luminous core, and an angled terminal.
 * The sweep stays inside the chart area's projected span and terminates at the
 * edge matching the requested motion direction.
 */
export function createFlickVisualShape(
  left: PerspectivePoint,
  right: PerspectivePoint,
  direction: "left" | "right",
): FlickVisualShape {
  const minimumX = Math.min(left.x, right.x);
  const maximumX = Math.max(left.x, right.x);
  const span = Math.max(1, maximumX - minimumX);
  const sign = direction === "left" ? -1 : 1;
  const tailX = direction === "left" ? maximumX : minimumX;
  const terminalX = direction === "left" ? minimumX : maximumX;
  const tailY = direction === "left" ? right.y : left.y;
  const terminalY = direction === "left" ? left.y : right.y;
  const terminalHeight = clamp(span * 0.18, 9, 24);
  const terminalWidth = Math.min(span * 0.28, terminalHeight * 0.9);
  const steps = 14;
  const upper: PerspectivePoint[] = [];
  const lower: PerspectivePoint[] = [];
  const coreUpper: PerspectivePoint[] = [];
  const coreLower: PerspectivePoint[] = [];

  for (let index = 0; index <= steps; index += 1) {
    const progress = index / steps;
    const thickness = Math.max(1.2, terminalHeight * progress ** 0.58);
    const baseline = tailY + (terminalY - tailY) * progress
      + Math.sin(progress * Math.PI) * terminalHeight * 0.1;
    const x = tailX + (terminalX - tailX) * progress;
    upper.push({ x, y: baseline - thickness / 2 });
    lower.push({ x, y: baseline + thickness / 2 });

    const coreCenter = baseline + thickness * 0.16;
    const coreHalf = Math.min(thickness * 0.22, 1.8);
    coreUpper.push({ x, y: coreCenter - coreHalf });
    coreLower.push({ x, y: coreCenter + coreHalf });
  }

  const terminal = [
    { x: terminalX - sign * terminalWidth, y: terminalY - terminalHeight * 0.58 },
    { x: terminalX - sign * terminalWidth * 0.08, y: terminalY - terminalHeight * 0.38 },
    { x: terminalX, y: terminalY + terminalHeight * 0.42 },
    { x: terminalX - sign * terminalWidth * 0.72, y: terminalY + terminalHeight * 0.62 },
    { x: terminalX - sign * terminalWidth, y: terminalY + terminalHeight * 0.22 },
    { x: terminalX - sign * terminalWidth * 0.82, y: terminalY - terminalHeight * 0.32 },
  ];

  return {
    base: [...upper, ...lower.reverse()],
    core: [...coreUpper, ...coreLower.reverse()],
    terminal,
    tail: upper[0],
    terminalCenter: { x: terminalX, y: terminalY },
  };
}

function unprojectSurface(
  layout: PerspectiveLayout,
  surface: GroundSurface | "sky",
  screenX: number,
  screenY: number,
): { depth: number; worldX: number } | undefined {
  const equation = surfaceEquation(surface);
  const normalizedX = (screenX - layout.centerX) / layout.horizontalScaleNear;
  const normalizedY = screenY - layout.groundProjectionOriginY;
  const numerator = normalizedY
    + layout.verticalScaleNear * equation.slope * normalizedX;
  const denominator = layout.groundJudgeY - layout.groundProjectionOriginY
    - layout.verticalScaleNear * equation.intercept;
  const scale = numerator / denominator;
  if (!Number.isFinite(scale) || scale <= 0) return undefined;
  const depth = (1 / scale - 1) / layout.perspectiveStrength;
  const worldX = normalizedX / scale;
  if (depth < -EPSILON || depth > 1 + EPSILON) return undefined;
  if (worldX < equation.minimumX - EPSILON || worldX > equation.maximumX + EPSILON) return undefined;
  return { depth: clamp(depth, 0, 1), worldX: clamp(worldX, equation.minimumX, equation.maximumX) };
}

export function groundPositionAtScreen(
  layout: PerspectiveLayout,
  screenX: number,
  screenY: number,
): GroundScreenPosition | undefined {
  const geometry = GAMEPLAY_TRACK_GEOMETRY;
  const surfaces: GroundSurface[] = ["left-side", "ground", "right-side"];
  for (const surface of surfaces) {
    const result = unprojectSurface(layout, surface, screenX, screenY);
    if (!result) continue;
    if (surface === "left-side") {
      const laneCoordinate = (
        result.worldX + geometry.sideOuterHalfWidth
      ) / (geometry.sideOuterHalfWidth - geometry.groundHalfWidth);
      return { depth: result.depth, lane: 0, laneCoordinate, surface };
    }
    if (surface === "right-side") {
      const laneCoordinate = 5 + (
        result.worldX - geometry.groundHalfWidth
      ) / (geometry.sideOuterHalfWidth - geometry.groundHalfWidth);
      return { depth: result.depth, lane: 5, laneCoordinate, surface };
    }
    const centralRatio = (result.worldX + geometry.groundHalfWidth)
      / (geometry.groundHalfWidth * 2);
    const laneCoordinate = 1 + centralRatio * 4;
    return {
      depth: result.depth,
      lane: Math.min(4, 1 + Math.floor(clamp(centralRatio, 0, 1 - EPSILON) * 4)),
      laneCoordinate,
      surface,
    };
  }
  return undefined;
}

export function skyPositionAtScreen(
  layout: PerspectiveLayout,
  screenX: number,
  screenY: number,
): SkyScreenPosition | undefined {
  const result = unprojectSurface(layout, "sky", screenX, screenY);
  if (!result) return undefined;
  const geometry = GAMEPLAY_TRACK_GEOMETRY;
  return {
    depth: result.depth,
    ratio: (result.worldX + geometry.skyHalfWidth) / (geometry.skyHalfWidth * 2),
  };
}

// Compatibility helpers for callers that work with progress instead of depth.
export function leftAt(layout: PerspectiveLayout, progress: number): number {
  return groundBoundaryPoint(layout, 1, 1 - progress).x;
}

export function rightAt(layout: PerspectiveLayout, progress: number): number {
  return groundBoundaryPoint(layout, 5, 1 - progress).x;
}

export function xAt(layout: PerspectiveLayout, ratio: number, progress: number): number {
  return skyPoint(layout, ratio, 1 - progress).x;
}

export function yAt(
  layout: PerspectiveLayout,
  layer: PerspectiveLayer,
  progress: number,
): number {
  const depth = 1 - progress;
  return layer === "sky"
    ? skyPoint(layout, 0.5, depth).y
    : projectTrackPoint(layout, { x: 0, height: 0 }, depth).y;
}

export function depthAtY(
  layout: PerspectiveLayout,
  layer: PerspectiveLayer,
  y: number,
): number | undefined {
  const result = unprojectSurface(layout, layer === "sky" ? "sky" : "ground", layout.centerX, y);
  return result?.depth;
}

export function ratioAtX(
  layout: PerspectiveLayout,
  x: number,
  depth: number,
): number | undefined {
  const left = skyPoint(layout, 0, depth).x;
  const right = skyPoint(layout, 1, depth).x;
  if (x < left || x > right) return undefined;
  return (x - left) / (right - left);
}

export function laneAtX(
  layout: PerspectiveLayout,
  x: number,
  depth: number,
): number | undefined {
  const boundaries = Array.from({ length: 7 }, (_, index) => groundBoundaryPoint(layout, index, depth).x);
  if (x < boundaries[0] || x > boundaries[6]) return undefined;
  for (let lane = 0; lane < 6; lane += 1) {
    if (x <= boundaries[lane + 1] || lane === 5) return lane;
  }
  return undefined;
}
