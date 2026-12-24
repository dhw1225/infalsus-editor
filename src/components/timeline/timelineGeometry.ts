import {
  createFlickVisualShape,
  timelineXAtTime,
  type FlickDirection,
  type TimelineObject,
  type TimelineView,
} from "../../core";

export const TIMELINE_ZOOM_FACTOR = 1.25;
// One vertical layout for drawing, marker hits and the loop gesture. The six
// lanes fill the space left by the ruler, waveform and event/measure strip.
export function timelineMetrics(surfaceHeight: number, waveformAvailable: boolean) {
  const rulerHeight = 20;
  const waveformHeight = waveformAvailable ? Math.max(16, Math.round((surfaceHeight - 60) * .62)) : 0;
  const eventHeight = 15;
  const markerTop = rulerHeight + waveformHeight;
  const groundTop = markerTop + eventHeight;
  const laneHeight = Math.max(1, (surfaceHeight - groundTop) / 6);
  return { surfaceHeight, rulerHeight, waveformHeight, eventHeight, markerTop, groundTop, laneHeight };
}

export type TimelineMetrics = ReturnType<typeof timelineMetrics>;

export const TIMELINE_COLORS = {
  background: "#0b111a",
  ruler: "#171f2d",
  rulerText: "#acbed4",
  measureText: "#96bacd",
  measureStrip: "#111c29",
  laneDivider: "rgba(138, 178, 211, .12)",
  alternateLane: "rgba(81, 145, 179, .055)",
  waveform: "#267687",
  waveformPeak: "#69dbea",
  minorTick: "rgba(91, 122, 148, .24)",
  majorTick: "rgba(130, 175, 198, .48)",
  beat: "rgba(121, 173, 195, .23)",
  measure: "rgba(151, 202, 225, .46)",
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

export function skyBandBounds(centerValue: number, widthValue: number, metrics: TimelineMetrics): { top: number; bottom: number } {
  const center = Math.max(0, Math.min(1, centerValue));
  const halfWidth = Math.max(0.025, Math.min(0.5, widthValue / 2));
  return {
    top: metrics.groundTop + Math.max(0, center - halfWidth) * metrics.laneHeight * 6 + 0.5,
    bottom: metrics.groundTop + Math.min(1, center + halfWidth) * metrics.laneHeight * 6 - 0.5,
  };
}

export function skyCoordinateY(value: number, metrics: TimelineMetrics): number {
  return metrics.groundTop + Math.max(0, Math.min(1, value)) * metrics.laneHeight * 6;
}

export function timelineObjectBandBounds(object: TimelineObject, metrics: TimelineMetrics): { top: number; bottom: number } {
  if (object.kind === "tempo" || object.kind === "scroll-speed") {
    return { top: metrics.markerTop + 1, bottom: metrics.markerTop + metrics.eventHeight - 1 };
  }
  if (isSkyTimelineObject(object)) {
    const band = skyBandBounds(object.skyCenter ?? 0.5, object.skyWidth ?? 0.1, metrics);
    if (object.kind !== "flick" || band.bottom - band.top >= 10) return band;
    // The minimum-size terminal must stay inside the lanes even for very
    // narrow Flicks at SKY 0 or 1. Use this same band for hit testing.
    const center = Math.max(metrics.groundTop + 5, Math.min(metrics.surfaceHeight - 5, (band.top + band.bottom) / 2));
    return { top: center - 4, bottom: center + 4 };
  }
  const laneStart = Math.max(0, Math.min(5, Math.round(object.laneStart ?? 0)));
  const laneEnd = Math.max(laneStart + 1, Math.min(6, laneStart + Math.round(object.laneSpan ?? 1)));
  return {
    top: metrics.groundTop + laneStart * metrics.laneHeight + 0.5,
    bottom: metrics.groundTop + laneEnd * metrics.laneHeight - 0.5,
  };
}

export interface TimelineMarkerHitOptions {
  x: number;
  y: number;
  detailedMarkers: boolean;
  visibleObjects: readonly TimelineObject[];
  view: TimelineView;
  surfaceWidth: number;
  metrics: TimelineMetrics;
}

export function timelineMarkerAt({
  x,
  y,
  detailedMarkers,
  visibleObjects,
  view,
  surfaceWidth,
  metrics,
}: TimelineMarkerHitOptions): TimelineObject | undefined {
  if (!detailedMarkers) return undefined;
  let best: { object: TimelineObject; distance: number } | undefined;
  for (const object of visibleObjects) {
    const vertical = timelineObjectBandBounds(object, metrics);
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
  const shape = createFlickVisualShape({ x: -size, y: 0 }, { x: size, y: 0 }, direction, size / 120);
  // Timeline time runs horizontally, so the SKY horizontal axis becomes Y.
  const rotate = (point: TimelineMarkerPoint): TimelineMarkerPoint => ({ x: x + Math.abs(point.y), y: y + point.x });
  return {
    body: shape.base.map(rotate),
    core: [rotate(shape.tail), rotate(shape.terminalCenter)],
    terminal: [rotate(shape.terminal[1]), rotate(shape.terminal[4])],
    tail: rotate(shape.tail),
    terminalCenter: rotate(shape.terminalCenter),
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
