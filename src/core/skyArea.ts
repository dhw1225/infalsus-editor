import { rational, rationalEquals, rationalToNumber } from "./rational";
import { skyPointFromBounds } from "./noteEditing";
import { noteEndUs, noteStartUs } from "./types";
import type { Easing, Rational, SkyAreaNote, SkyAreaPoint, SkyAreaSegment } from "./types";

export const SKY_AREA_BOUNDARY_TOLERANCE = 0.02;
export const SKY_AREA_SAFE_DURATION_US = 300_000;
export const SKY_AREA_FORCED_MISS_US = 500_000;
const SKY_AREA_JOIN_EPSILON = 1e-6;

export interface SkyAreaBoundarySpan {
  left: number;
  right: number;
}

export interface SkyAreaTimingTolerance {
  beatSnapToleranceUs(startUs: number, endUs?: number): number;
}

interface ExactBoundary {
  numerator: bigint;
  denominator: bigint;
}

function exactRationalParts(value: Rational): { numerator: bigint; denominator: bigint } {
  const normalized = rational(value.numerator, value.denominator);
  return {
    numerator: BigInt(normalized.numerator),
    denominator: BigInt(normalized.denominator),
  };
}

function exactSkyBoundarySpan(point: SkyAreaPoint): { left: ExactBoundary; right: ExactBoundary } {
  const center = exactRationalParts(point.center);
  const width = exactRationalParts(point.width);
  const denominator = center.denominator * width.denominator;
  const centerNumerator = 2n * center.numerator * width.denominator;
  const widthNumerator = width.numerator * center.denominator;
  const left = { numerator: centerNumerator - widthNumerator, denominator };
  const right = { numerator: centerNumerator + widthNumerator, denominator };
  return compareExactBoundary(left, right) <= 0
    ? { left, right }
    : { left: right, right: left };
}

function compareExactBoundary(left: ExactBoundary, right: ExactBoundary): -1 | 0 | 1 {
  const leftValue = left.numerator * right.denominator;
  const rightValue = right.numerator * left.denominator;
  return leftValue < rightValue ? -1 : leftValue > rightValue ? 1 : 0;
}

function skyAreaEndpointSpansOverlap(previous: SkyAreaPoint, next: SkyAreaPoint): boolean {
  const previousSpan = exactSkyBoundarySpan(previous);
  const nextSpan = exactSkyBoundarySpan(next);
  const left = compareExactBoundary(previousSpan.left, nextSpan.left) >= 0
    ? previousSpan.left
    : nextSpan.left;
  const right = compareExactBoundary(previousSpan.right, nextSpan.right) <= 0
    ? previousSpan.right
    : nextSpan.right;
  return compareExactBoundary(left, right) <= 0;
}

function compareInteger(
  left: SkyAreaNote,
  right: SkyAreaNote,
  read: (note: SkyAreaNote) => number,
): number {
  const leftValue = read(left);
  const rightValue = read(right);
  return leftValue < rightValue ? -1 : leftValue > rightValue ? 1 : 0;
}

function compareSkyAreaOrder(left: SkyAreaNote, right: SkyAreaNote): number {
  const startComparison = compareInteger(left, right, noteStartUs);
  if (startComparison !== 0) return startComparison;
  const endComparison = compareInteger(left, right, noteEndUs);
  if (endComparison !== 0) return endComparison;
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

function latestSkyAreaSegment(note: SkyAreaNote): SkyAreaSegment | undefined {
  return note.segments.reduce<SkyAreaSegment | undefined>(
    (latest, segment) => !latest || segment.endUs > latest.endUs ? segment : latest,
    undefined,
  );
}

function earliestSkyAreaSegment(note: SkyAreaNote): SkyAreaSegment | undefined {
  return note.segments.reduce<SkyAreaSegment | undefined>(
    (earliest, segment) => !earliest || segment.startUs < earliest.startUs ? segment : earliest,
    undefined,
  );
}

export function skyAreaTimeToleranceUs(
  timing: SkyAreaTimingTolerance,
  previousEndUs: number,
  nextStartUs: number,
): number {
  return timing.beatSnapToleranceUs(previousEndUs, nextStartUs);
}

export function skyAreaTimesConnected(
  previousEndUs: number,
  nextStartUs: number,
  timing: SkyAreaTimingTolerance,
): boolean {
  const differenceUs = Math.abs(previousEndUs - nextStartUs);
  return Number.isFinite(differenceUs)
    && differenceUs <= skyAreaTimeToleranceUs(timing, previousEndUs, nextStartUs);
}

/** Returns the visual end time after bridging one permitted microsecond-scale gap. */
export function skyAreaRenderEndUs(
  segmentEndUs: number,
  nextStartUs: number | undefined,
  timing: SkyAreaTimingTolerance,
): number {
  if (nextStartUs === undefined || !skyAreaTimesConnected(segmentEndUs, nextStartUs, timing)) {
    return segmentEndUs;
  }
  return Math.max(segmentEndUs, nextStartUs);
}

export interface SkyAreaEndpointRef {
  segmentId: string;
  endpoint: "start" | "end";
}

/** A SkyArea width edit; `linked` is the coincident other side of a continuous join. */
export interface SkyAreaEditTarget extends SkyAreaEndpointRef {
  linked?: SkyAreaEndpointRef;
}

export interface SkyAreaEditPoint extends SkyAreaEditTarget {
  timeUs: number;
  point: SkyAreaPoint;
}

export function skyAreaPointsEqual(left: SkyAreaPoint, right: SkyAreaPoint): boolean {
  return rationalEquals(left.center, right.center) && rationalEquals(left.width, right.width);
}

/**
 * Lists every editable boundary of a SkyArea chain: its start, each join and its end. A join
 * whose sides are connected in time and share one centre/width is a single point that edits
 * both sides together; any other join keeps both endpoints separately editable.
 */
export function skyAreaEditPoints(
  note: SkyAreaNote,
  timing: SkyAreaTimingTolerance,
): SkyAreaEditPoint[] {
  const continuousJoin = (previous: SkyAreaSegment, next: SkyAreaSegment) => (
    skyAreaTimesConnected(previous.endUs, next.startUs, timing)
    && skyAreaPointsEqual(previous.end, next.start)
  );
  const points: SkyAreaEditPoint[] = [];
  note.segments.forEach((segment, index) => {
    const previous = note.segments[index - 1];
    if (!previous || !continuousJoin(previous, segment)) {
      points.push({ segmentId: segment.id, endpoint: "start", timeUs: segment.startUs, point: segment.start });
    }
    const next = note.segments[index + 1];
    points.push({
      segmentId: segment.id,
      endpoint: "end",
      timeUs: segment.endUs,
      point: segment.end,
      linked: next && continuousJoin(segment, next) ? { segmentId: next.id, endpoint: "start" } : undefined,
    });
  });
  return points;
}

/** Returns whether two SkyAreas can be joined without changing either endpoint. */
export function skyAreaJoinable(
  previous: SkyAreaNote,
  next: SkyAreaNote,
  timing: SkyAreaTimingTolerance,
): boolean {
  if (previous.segments.length === 0 || next.segments.length === 0) return false;
  if (!skyAreaTimesConnected(noteEndUs(previous), noteStartUs(next), timing)) return false;
  const previousSegment = latestSkyAreaSegment(previous);
  const nextSegment = earliestSkyAreaSegment(next);
  if (!previousSegment || !nextSegment) return false;
  return skyAreaEndpointSpansOverlap(previousSegment.end, nextSegment.start);
}

/** Returns a new chronological order without mutating the selected notes. */
export function orderSkyAreasForMerge(notes: readonly SkyAreaNote[]): SkyAreaNote[] {
  return [...notes].sort(compareSkyAreaOrder);
}

/** Split a SkyArea before an existing segment without changing any segment data. */
export function splitSkyAreaAtSegment(
  note: SkyAreaNote,
  segmentId: string,
  newNoteId: string,
): { before: SkyAreaNote; after: SkyAreaNote } | undefined {
  const index = note.segments.findIndex((segment) => segment.id === segmentId);
  if (index <= 0 || index >= note.segments.length) return undefined;
  const snapshot = structuredClone(note);
  return {
    before: {
      ...snapshot,
      segments: structuredClone(note.segments.slice(0, index)),
    },
    after: {
      ...snapshot,
      id: newNoteId,
      nativeGroupId: undefined,
      segments: structuredClone(note.segments.slice(index)),
    },
  };
}

/** Returns whether all selected SkyAreas form one time-connected chain. */
export function canMergeSkyAreas(
  notes: readonly SkyAreaNote[],
  timing: SkyAreaTimingTolerance,
): boolean {
  if (notes.length < 2) return false;
  const ordered = orderSkyAreasForMerge(notes);
  for (let index = 1; index < ordered.length; index += 1) {
    if (!skyAreaJoinable(ordered[index - 1], ordered[index], timing)) return false;
  }
  return true;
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
  return skyPointFromBounds(left, right);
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
