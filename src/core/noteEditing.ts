import { rationalFromFloat, rationalToNumber } from "./rational";
import type { FieldPoint, NoteV1, Rational } from "./types";

const SKY_MIN_WIDTH = 0.01;

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

export function legalGroundLaneStart(laneStart: number, laneSpan: number): number {
  const span = Math.max(1, Math.round(laneSpan));
  if (span === 1) return clamp(Math.round(laneStart), 0, 5);
  return clamp(Math.round(laneStart), 1, Math.max(1, 5 - span));
}

export interface SkyBounds {
  left: number;
  right: number;
}

export function skyBounds(center: Rational, width: Rational): SkyBounds {
  const centerValue = rationalToNumber(center);
  const halfWidth = rationalToNumber(width) / 2;
  return { left: centerValue - halfWidth, right: centerValue + halfWidth };
}

export function clampedSkyTranslation(
  bounds: readonly SkyBounds[],
  requestedDelta: number,
): number {
  if (bounds.length === 0 || !Number.isFinite(requestedDelta)) return 0;
  const minimumLeft = Math.min(...bounds.map((item) => item.left));
  const maximumRight = Math.max(...bounds.map((item) => item.right));
  return clamp(requestedDelta, -minimumLeft, 1 - maximumRight);
}

export function translatedSkyCenter(center: Rational, delta: number): Rational {
  return rationalFromFloat(rationalToNumber(center) + delta);
}

export function noteSkyBounds(note: Extract<NoteV1, { type: "flick" | "field" }>): SkyBounds[] {
  if (note.type === "flick") return [skyBounds(note.center, note.width)];
  return note.segments.flatMap((segment) => [
    skyBounds(segment.start.center, segment.start.width),
    skyBounds(segment.end.center, segment.end.width),
  ]);
}

export function resizeSkyPoint(
  point: FieldPoint,
  edge: "left" | "right",
  requestedEdge: number,
  minimumWidth = SKY_MIN_WIDTH,
): FieldPoint {
  const bounds = skyBounds(point.center, point.width);
  const safeMinimumWidth = clamp(minimumWidth, Number.EPSILON, 1);
  const fixedEdge = edge === "left" ? bounds.right : bounds.left;
  const movingEdge = edge === "left"
    ? clamp(requestedEdge, 0, fixedEdge - safeMinimumWidth)
    : clamp(requestedEdge, fixedEdge + safeMinimumWidth, 1);
  const left = edge === "left" ? movingEdge : fixedEdge;
  const right = edge === "right" ? movingEdge : fixedEdge;
  return {
    center: rationalFromFloat((left + right) / 2),
    width: rationalFromFloat(right - left),
  };
}
