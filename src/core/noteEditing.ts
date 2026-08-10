import { rational, rationalFromFloat, rationalToNumber, subtractRational } from "./rational";
import type { FlickNote, SkyAreaNote, SkyAreaPoint, NoteV1, Rational } from "./types";

const SKY_MIN_WIDTH = 0.01;

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

export function legalGroundLaneStart(laneStart: number, laneSpan: number): number {
  const span = Math.max(1, Math.round(laneSpan));
  if (span === 1) return clamp(Math.round(laneStart), 0, 5);
  return clamp(Math.round(laneStart), 1, Math.max(1, 5 - span));
}

type GroundNote = Extract<NoteV1, { type: "tap" | "hold" }>;

function groundLaneEnd(note: GroundNote): number {
  return note.laneStart + note.laneSpan;
}

export function groundNotesOverlap(left: GroundNote, right: GroundNote): boolean {
  const lanesOverlap = left.laneStart < groundLaneEnd(right)
    && right.laneStart < groundLaneEnd(left);
  if (!lanesOverlap) return false;
  if (left.type === "tap" && right.type === "tap") return left.timeUs === right.timeUs;
  if (left.type === "tap" && right.type === "hold") {
    return left.timeUs >= right.timeUs && left.timeUs < right.timeUs + right.durationUs;
  }
  if (left.type === "hold" && right.type === "tap") {
    return right.timeUs >= left.timeUs && right.timeUs < left.timeUs + left.durationUs;
  }
  if (left.type !== "hold" || right.type !== "hold") return false;
  return left.timeUs < right.timeUs + right.durationUs
    && right.timeUs < left.timeUs + left.durationUs;
}

export function firstGroundOverlap(notes: readonly NoteV1[]): [GroundNote, GroundNote] | undefined {
  const ground = notes.filter((note): note is GroundNote => note.type === "tap" || note.type === "hold");
  for (let leftIndex = 0; leftIndex < ground.length; leftIndex += 1) {
    for (let rightIndex = leftIndex + 1; rightIndex < ground.length; rightIndex += 1) {
      if (groundNotesOverlap(ground[leftIndex], ground[rightIndex])) {
        return [ground[leftIndex], ground[rightIndex]];
      }
    }
  }
  return undefined;
}

export function clampedGroundTranslation(
  notes: readonly GroundNote[],
  requestedDelta: number,
  lanePositions: readonly number[] = [],
): number {
  if (notes.length + lanePositions.length === 0 || !Number.isFinite(requestedDelta)) return 0;
  const rounded = Math.round(requestedDelta);
  let minimum = -Infinity;
  let maximum = Infinity;
  for (const note of notes) {
    const span = Math.max(1, Math.round(note.laneSpan));
    const legalMinimum = span === 1 ? 0 : 1;
    const legalMaximum = span === 1 ? 5 : Math.max(1, 5 - span);
    minimum = Math.max(minimum, legalMinimum - note.laneStart);
    maximum = Math.min(maximum, legalMaximum - note.laneStart);
  }
  for (const lane of lanePositions) {
    const roundedLane = Math.round(lane);
    minimum = Math.max(minimum, -roundedLane);
    maximum = Math.min(maximum, 5 - roundedLane);
  }
  return clamp(rounded, minimum, maximum);
}

export function mirroredNote(note: NoteV1): NoteV1 {
  if (note.type === "tap" || note.type === "hold") {
    return { ...note, laneStart: 6 - note.laneStart - note.laneSpan };
  }
  if (note.type === "flick") {
    const direction = note.direction === "left" ? "right" : "left";
    return {
      ...note,
      center: subtractRational(rational(1), note.center),
      direction,
      nativeCode: note.nativeCode === undefined ? undefined : direction === "left" ? 16 : 4,
    };
  }
  return {
    ...note,
    segments: note.segments.map((segment) => ({
      ...segment,
      start: { ...segment.start, center: subtractRational(rational(1), segment.start.center) },
      end: { ...segment.end, center: subtractRational(rational(1), segment.end.center) },
      leftEasing: segment.rightEasing,
      rightEasing: segment.leftEasing,
    })),
  };
}

export interface SelectionRectangle {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface SelectionPoint {
  x: number;
  y: number;
}

function pointInRectangle(point: SelectionPoint, rectangle: SelectionRectangle): boolean {
  return point.x >= rectangle.left && point.x <= rectangle.right
    && point.y >= rectangle.top && point.y <= rectangle.bottom;
}

function orientation(a: SelectionPoint, b: SelectionPoint, c: SelectionPoint): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function segmentsIntersect(
  a: SelectionPoint,
  b: SelectionPoint,
  c: SelectionPoint,
  d: SelectionPoint,
): boolean {
  const abC = orientation(a, b, c);
  const abD = orientation(a, b, d);
  const cdA = orientation(c, d, a);
  const cdB = orientation(c, d, b);
  const onSegment = (start: SelectionPoint, point: SelectionPoint, end: SelectionPoint) => (
    point.x >= Math.min(start.x, end.x) && point.x <= Math.max(start.x, end.x)
    && point.y >= Math.min(start.y, end.y) && point.y <= Math.max(start.y, end.y)
  );
  if (abC === 0 && onSegment(a, c, b)) return true;
  if (abD === 0 && onSegment(a, d, b)) return true;
  if (cdA === 0 && onSegment(c, a, d)) return true;
  if (cdB === 0 && onSegment(c, b, d)) return true;
  return Math.sign(abC) !== Math.sign(abD) && Math.sign(cdA) !== Math.sign(cdB);
}

export function rectangleIntersectsPolygon(
  rectangle: SelectionRectangle,
  polygon: readonly SelectionPoint[],
): boolean {
  if (polygon.length === 0) return false;
  if (polygon.some((point) => pointInRectangle(point, rectangle))) return true;
  const corners: SelectionPoint[] = [
    { x: rectangle.left, y: rectangle.top },
    { x: rectangle.right, y: rectangle.top },
    { x: rectangle.right, y: rectangle.bottom },
    { x: rectangle.left, y: rectangle.bottom },
  ];
  const pointInPolygon = (point: SelectionPoint) => {
    let inside = false;
    for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index++) {
      const currentPoint = polygon[index];
      const previousPoint = polygon[previous];
      if (((currentPoint.y > point.y) !== (previousPoint.y > point.y))
        && point.x < (previousPoint.x - currentPoint.x) * (point.y - currentPoint.y)
          / (previousPoint.y - currentPoint.y) + currentPoint.x) inside = !inside;
    }
    return inside;
  };
  if (corners.some(pointInPolygon)) return true;
  for (let polygonIndex = 0; polygonIndex < polygon.length; polygonIndex += 1) {
    const a = polygon[polygonIndex];
    const b = polygon[(polygonIndex + 1) % polygon.length];
    for (let cornerIndex = 0; cornerIndex < corners.length; cornerIndex += 1) {
      if (segmentsIntersect(a, b, corners[cornerIndex], corners[(cornerIndex + 1) % corners.length])) {
        return true;
      }
    }
  }
  return false;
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

export function noteSkyBounds(note: FlickNote | SkyAreaNote): SkyBounds[] {
  if (note.type === "flick") return [skyBounds(note.center, note.width)];
  return note.segments.flatMap((segment) => [
    skyBounds(segment.start.center, segment.start.width),
    skyBounds(segment.end.center, segment.end.width),
  ]);
}

export function resizeSkyPoint(
  point: SkyAreaPoint,
  edge: "left" | "right",
  requestedEdge: number,
  minimumWidth = SKY_MIN_WIDTH,
): SkyAreaPoint {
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
