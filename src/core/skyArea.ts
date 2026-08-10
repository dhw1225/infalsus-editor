import { rationalFromFloat, rationalToNumber } from "./rational";
import type { Easing, SkyAreaPoint, SkyAreaSegment } from "./types";

export const SKY_AREA_BOUNDARY_TOLERANCE = 0.02;
export const SKY_AREA_SAFE_DURATION_US = 300_000;
export const SKY_AREA_FORCED_MISS_US = 500_000;
const SKY_AREA_JOIN_EPSILON = 1e-6;

export interface SkyAreaBoundarySpan {
  left: number;
  right: number;
}

/**
 * Returns the parts that belong to exactly one of two SkyArea endpoint spans.
 * Shared area at a segment join can therefore be filled continuously while
 * separated endpoint pieces retain their visible boundary line.
 */
export function skyAreaJoinSpans(
  previous: SkyAreaBoundarySpan,
  next: SkyAreaBoundarySpan,
): SkyAreaBoundarySpan[] {
  const previousLeft = Math.min(previous.left, previous.right);
  const previousRight = Math.max(previous.left, previous.right);
  const nextLeft = Math.min(next.left, next.right);
  const nextRight = Math.max(next.left, next.right);
  const points = [...new Set([previousLeft, previousRight, nextLeft, nextRight])]
    .sort((left, right) => left - right);
  const spans: SkyAreaBoundarySpan[] = [];
  for (let index = 0; index + 1 < points.length; index += 1) {
    const left = points[index];
    const right = points[index + 1];
    if (right - left <= SKY_AREA_JOIN_EPSILON) continue;
    const middle = (left + right) / 2;
    const inPrevious = middle > previousLeft && middle < previousRight;
    const inNext = middle > nextLeft && middle < nextRight;
    if (inPrevious === inNext) continue;
    const previousSpan = spans.at(-1);
    if (previousSpan && Math.abs(previousSpan.right - left) <= SKY_AREA_JOIN_EPSILON) {
      previousSpan.right = right;
    } else {
      spans.push({ left, right });
    }
  }
  return spans;
}

export function applyEasing(easing: Easing, progress: number): number {
  const t = Math.min(1, Math.max(0, progress));
  switch (easing) {
    case "ease-out":
      return Math.sin((t * Math.PI) / 2);
    case "ease-in":
      return 1 - Math.cos((t * Math.PI) / 2);
    default:
      return t;
  }
}

export function skyAreaPointAt(segment: SkyAreaSegment, timeUs: number): SkyAreaPoint {
  const durationUs = Math.max(1, segment.endUs - segment.startUs);
  const progress = (timeUs - segment.startUs) / durationUs;
  const startLeft = rationalToNumber(segment.start.center) - rationalToNumber(segment.start.width) / 2;
  const startRight = rationalToNumber(segment.start.center) + rationalToNumber(segment.start.width) / 2;
  const endLeft = rationalToNumber(segment.end.center) - rationalToNumber(segment.end.width) / 2;
  const endRight = rationalToNumber(segment.end.center) + rationalToNumber(segment.end.width) / 2;
  const left = startLeft + (endLeft - startLeft) * applyEasing(segment.leftEasing, progress);
  const right = startRight + (endRight - startRight) * applyEasing(segment.rightEasing, progress);
  return {
    center: rationalFromFloat((left + right) / 2),
    width: rationalFromFloat(right - left),
  };
}

export function skyAreaBoundsAt(
  segment: SkyAreaSegment,
  timeUs: number,
  withTolerance = false,
): { left: number; right: number } {
  const durationUs = Math.max(1, segment.endUs - segment.startUs);
  const progress = (timeUs - segment.startUs) / durationUs;
  const startLeft = rationalToNumber(segment.start.center) - rationalToNumber(segment.start.width) / 2;
  const startRight = rationalToNumber(segment.start.center) + rationalToNumber(segment.start.width) / 2;
  const endLeft = rationalToNumber(segment.end.center) - rationalToNumber(segment.end.width) / 2;
  const endRight = rationalToNumber(segment.end.center) + rationalToNumber(segment.end.width) / 2;
  const tolerance = withTolerance ? SKY_AREA_BOUNDARY_TOLERANCE : 0;
  return {
    left: startLeft + (endLeft - startLeft) * applyEasing(segment.leftEasing, progress) - tolerance,
    right: startRight + (endRight - startRight) * applyEasing(segment.rightEasing, progress) + tolerance,
  };
}

export interface SkyAreaSafetyState {
  remainingSafeUs: number;
  remainingForcedMissUs: number;
  broken: boolean;
}

export function initialSkyAreaSafetyState(): SkyAreaSafetyState {
  return {
    remainingSafeUs: SKY_AREA_SAFE_DURATION_US,
    remainingForcedMissUs: 0,
    broken: false,
  };
}

export function updateSkyAreaSafety(
  state: SkyAreaSafetyState,
  deltaUs: number,
  inside: boolean,
  active = true,
): SkyAreaSafetyState {
  if (deltaUs <= 0) return state;
  let forced = Math.max(0, state.remainingForcedMissUs - deltaUs);
  if (forced > 0) return { ...state, remainingForcedMissUs: forced, broken: true };

  if (!active || inside) {
    return {
      remainingSafeUs: Math.min(SKY_AREA_SAFE_DURATION_US, state.remainingSafeUs + deltaUs),
      remainingForcedMissUs: 0,
      broken: false,
    };
  }

  const remainingSafeUs = Math.max(0, state.remainingSafeUs - deltaUs * 2);
  if (remainingSafeUs > 0) {
    return { remainingSafeUs, remainingForcedMissUs: 0, broken: false };
  }
  forced = SKY_AREA_FORCED_MISS_US;
  return { remainingSafeUs: 0, remainingForcedMissUs: forced, broken: true };
}
