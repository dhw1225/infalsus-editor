import {
  timelineXAtTime,
  type FlickDirection,
  type TimelineObject,
  type TimelineView,
} from "../../core";

export const TIMELINE_ZOOM_FACTOR = 1.25;
export const RULER_HEIGHT = 14;
export const WAVEFORM_HEIGHT = 26;
export const MARKER_HEIGHT = 69;
export const SURFACE_HEIGHT = RULER_HEIGHT + WAVEFORM_HEIGHT + MARKER_HEIGHT;
export const MARKER_TOP = RULER_HEIGHT + WAVEFORM_HEIGHT;
export const EVENT_STRIP_HEIGHT = 9;
export const GROUND_TOP = MARKER_TOP + EVENT_STRIP_HEIGHT;
export const GROUND_LANE_HEIGHT = (MARKER_HEIGHT - EVENT_STRIP_HEIGHT) / 6;

export const TIMELINE_COLORS = {
  background: "#090d16",
  ruler: "#101622",
  waveform: "#265e6c",
  waveformPeak: "#57a9b8",
  minorTick: "rgba(91, 122, 148, .24)",
  majorTick: "rgba(130, 175, 198, .48)",
  beat: "rgba(109, 163, 185, .38)",
  measure: "rgba(196, 234, 255, .72)",
  beatZero: "#b58aff",
  ground: "#56c7ee",
  sky: "#b58aff",
  flickLeft: "#ffd257",
  flickRight: "#73efb4",
  tempo: "#ff668e",
  scroll: "#ffa55e",
  lane: "#84e0ff",
  selected: "#ffffff",
} as const;

export function formatTimelineClock(timeUs: number): string {
  const sign = timeUs < 0 ? "−" : "";
  const totalMs = Math.abs(Math.round(timeUs / 1_000));
  const minutes = Math.floor(totalMs / 60_000);
  const seconds = Math.floor(totalMs % 60_000 / 1_000);
  const milliseconds = totalMs % 1_000;
  return minutes > 0
    ? `${sign}${minutes}:${String(seconds).padStart(2, "0")}.${String(milliseconds).padStart(3, "0")}`
    : `${sign}${seconds}.${String(milliseconds).padStart(3, "0")}s`;
}

export function timelineObjectColor(kind: TimelineObject["kind"]): string {
  if (kind === "tempo") return TIMELINE_COLORS.tempo;
  if (kind === "scroll-speed") return TIMELINE_COLORS.scroll;
  if (kind === "lane-visibility") return TIMELINE_COLORS.lane;
  if (kind === "tap" || kind === "hold") return TIMELINE_COLORS.ground;
  return TIMELINE_COLORS.sky;
}

export function timelineFlickColor(direction: FlickDirection): string {
  return direction === "left" ? TIMELINE_COLORS.flickLeft : TIMELINE_COLORS.flickRight;
}

export function isGroundTimelineObject(object: TimelineObject): boolean {
  return object.kind === "tap" || object.kind === "hold" || object.kind === "lane-visibility";
}

export function isSkyTimelineObject(object: TimelineObject): boolean {
  return object.kind === "flick" || object.kind === "sky-area";
}

export function skyBandBounds(centerValue: number, widthValue: number): { top: number; bottom: number } {
  const center = Math.max(0, Math.min(1, centerValue));
  const halfWidth = Math.max(0.025, Math.min(0.5, widthValue / 2));
  return {
    top: GROUND_TOP + Math.max(0, center - halfWidth) * GROUND_LANE_HEIGHT * 6 + 0.5,
    bottom: GROUND_TOP + Math.min(1, center + halfWidth) * GROUND_LANE_HEIGHT * 6 - 0.5,
  };
}

export function skyCoordinateY(value: number): number {
  return GROUND_TOP + Math.max(0, Math.min(1, value)) * GROUND_LANE_HEIGHT * 6;
}

export function timelineObjectBandBounds(object: TimelineObject): { top: number; bottom: number } {
  if (object.kind === "tempo" || object.kind === "scroll-speed") {
    return { top: MARKER_TOP + 1, bottom: MARKER_TOP + EVENT_STRIP_HEIGHT - 1 };
  }
  if (isSkyTimelineObject(object)) {
    return skyBandBounds(object.skyCenter ?? 0.5, object.skyWidth ?? 0.1);
  }
  const laneStart = Math.max(0, Math.min(5, Math.round(object.laneStart ?? 0)));
  const laneEnd = Math.max(laneStart + 1, Math.min(6, laneStart + Math.round(object.laneSpan ?? 1)));
  return {
    top: GROUND_TOP + laneStart * GROUND_LANE_HEIGHT + 0.5,
    bottom: GROUND_TOP + laneEnd * GROUND_LANE_HEIGHT - 0.5,
  };
}

export interface TimelineMarkerHitOptions {
  x: number;
  y: number;
  detailedMarkers: boolean;
  visibleObjects: readonly TimelineObject[];
  view: TimelineView;
  surfaceWidth: number;
}

export function timelineMarkerAt({
  x,
  y,
  detailedMarkers,
  visibleObjects,
  view,
  surfaceWidth,
}: TimelineMarkerHitOptions): TimelineObject | undefined {
  if (!detailedMarkers) return undefined;
  let best: { object: TimelineObject; distance: number } | undefined;
  for (const object of visibleObjects) {
    const vertical = timelineObjectBandBounds(object);
    if (y < vertical.top - 2 || y > vertical.bottom + 2) continue;
    const startX = timelineXAtTime(object.startUs, view, surfaceWidth);
    const endX = timelineXAtTime(object.endUs, view, surfaceWidth);
    const insideSpan = object.endUs > object.startUs && x >= startX - 3 && x <= endX + 3;
    const distance = insideSpan ? 0 : Math.abs(x - startX);
    const replacesEqualGround = best && distance === best.distance
      && isSkyTimelineObject(object) && !isSkyTimelineObject(best.object);
    if (distance <= 7 && (!best || distance < best.distance || replacesEqualGround)) {
      best = { object, distance };
    }
  }
  return best?.object;
}

export interface TimelineMarkerPoint {
  x: number;
  y: number;
}

export interface TimelineFlickMarkerShape {
  body: TimelineMarkerPoint[];
  core: [TimelineMarkerPoint, TimelineMarkerPoint];
  terminal: [TimelineMarkerPoint, TimelineMarkerPoint];
  tail: TimelineMarkerPoint;
  terminalCenter: TimelineMarkerPoint;
}

export function timelineFlickMarkerShape(
  x: number,
  y: number,
  radius: number,
  direction: FlickDirection,
): TimelineFlickMarkerShape {
  const size = Math.max(1, radius);
  const sign = direction === "left" ? -1 : 1;
  const tail = { x, y: y - sign * size };
  const terminalCenter = { x, y: y + sign * size };
  const shoulderY = y + sign * size * 0.58;
  const body: TimelineMarkerPoint[] = [
    { x: x - size * 0.1, y: tail.y },
    { x: x - size * 0.5, y: shoulderY },
    { x: x - size * 0.58, y: terminalCenter.y },
    { x: x + size * 0.58, y: terminalCenter.y },
    { x: x + size * 0.5, y: shoulderY },
    { x: x + size * 0.1, y: tail.y },
  ];
  return {
    body,
    core: [
      { x, y: y - sign * size * 0.72 },
      { x, y: y + sign * size * 0.72 },
    ],
    terminal: [
      { x: x - size * 0.68, y: terminalCenter.y },
      { x: x + size * 0.68, y: terminalCenter.y },
    ],
    tail,
    terminalCenter,
  };
}

export function drawTimelineMarkerPath(
  context: CanvasRenderingContext2D,
  points: readonly TimelineMarkerPoint[],
): void {
  context.beginPath();
  context.moveTo(points[0].x, points[0].y);
  for (const point of points.slice(1)) context.lineTo(point.x, point.y);
  context.closePath();
}
