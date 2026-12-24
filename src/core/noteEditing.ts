import {
  addRational,
  compareRational,
  rational,
  rationalFromFloat,
  RATIONAL_FLOAT_RESOLUTION,
  rationalToNumber,
  rationalWithDenominator,
  subtractRational,
} from "./rational";
import type { FlickNote, SkyAreaNote, SkyAreaPoint, NoteV1, Rational } from "./types";

const SKY_MIN_WIDTH = 0.01;
export const SKY_COORDINATE_RESOLUTION = RATIONAL_FLOAT_RESOLUTION;
export const SKY_HORIZONTAL_DENOMINATORS = [16, 32, 64, 128] as const;
export type SkyHorizontalDenominator = typeof SKY_HORIZONTAL_DENOMINATORS[number];
export const DEFAULT_SKY_HORIZONTAL_DENOMINATOR: SkyHorizontalDenominator = 64;
const SKY_CENTER_RESOLUTION = SKY_COORDINATE_RESOLUTION * 2;
const ZERO_RATIONAL = rational(0);
const ONE_RATIONAL = rational(1);

export type SkyHorizontalGuideEmphasis = "minor" | "major" | "center";

export interface SkyHorizontalGuide {
  ratio: number;
  emphasis: SkyHorizontalGuideEmphasis;
}

export function normalizeSkyHorizontalDenominator(value: number): SkyHorizontalDenominator {
  const rounded = Math.round(value);
  return SKY_HORIZONTAL_DENOMINATORS.includes(rounded as SkyHorizontalDenominator)
    ? rounded as SkyHorizontalDenominator
    : DEFAULT_SKY_HORIZONTAL_DENOMINATOR;
}

/** Returns the closed horizontal SKY grid, including its boundary lines. */
export function skyHorizontalGuides(denominator: number): SkyHorizontalGuide[] {
  const grid = normalizeSkyHorizontalDenominator(denominator);
  const quarter = grid / 4;
  return Array.from({ length: grid + 1 }, (_, index) => ({
    ratio: index / grid,
    emphasis: index === grid / 2
      ? "center" as const
      : index % quarter === 0
        ? "major" as const
        : "minor" as const,
  }));
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

export function legalGroundLaneStart(laneStart: number, laneSpan: number): number {
  const span = Math.max(1, Math.round(laneSpan));
  if (span === 1) return clamp(Math.round(laneStart), 0, 5);
  return clamp(Math.round(laneStart), 1, Math.max(1, 5 - span));
}

/**
 * A ground range is either one side lane (0 or 5) or one to four contiguous
 * middle lanes. Inspector and batch edits reject anything else; validation
 * reports the same ranges as lane errors.
 */
export function isLegalGroundLaneRange(laneStart: number, laneSpan: number): boolean {
  if (!Number.isInteger(laneStart) || !Number.isInteger(laneSpan) || laneSpan < 1) return false;
  return laneSpan === 1
    ? laneStart >= 0 && laneStart <= 5
    : laneStart >= 1 && laneStart + laneSpan <= 5;
}

export type GroundNote = Extract<NoteV1, { type: "tap" | "hold" }>;

export type GroundResizeEdge = "left" | "right";

export type GroundConflictWitness = readonly string[];

export function groundNoteEndUs(note: GroundNote): number {
  return note.type === "hold" ? note.timeUs + note.durationUs : note.timeUs;
}

export function groundNotesTimeOverlap(left: GroundNote, right: GroundNote): boolean {
  if (left.type === "tap" && right.type === "tap") return left.timeUs === right.timeUs;
  if (left.type === "tap") {
    return right.timeUs <= left.timeUs && left.timeUs < groundNoteEndUs(right);
  }
  if (right.type === "tap") {
    return left.timeUs <= right.timeUs && right.timeUs < groundNoteEndUs(left);
  }
  return left.timeUs < groundNoteEndUs(right)
    && right.timeUs < groundNoteEndUs(left);
}

function groundLaneEnd(note: GroundNote): number {
  return note.laneStart + note.laneSpan;
}

export function groundNotesOverlap(left: GroundNote, right: GroundNote): boolean {
  const lanesOverlap = left.laneStart < groundLaneEnd(right)
    && right.laneStart < groundLaneEnd(left);
  return lanesOverlap && groundNotesTimeOverlap(left, right);
}

function witnessKey(witness: GroundConflictWitness): string {
  return [...new Set(witness)].sort().join("\u0000");
}

function appendWitness(
  witnesses: Map<string, GroundConflictWitness>,
  witness: GroundConflictWitness,
): void {
  const ids = [...new Set(witness)];
  if (ids.length === 0) return;
  const key = witnessKey(ids);
  if (!witnesses.has(key)) witnesses.set(key, ids);
}

function sameRangeConflictWitnesses(ground: readonly GroundNote[]): GroundConflictWitness[] {
  const groups = new Map<string, GroundNote[]>();
  for (const note of ground) {
    if (note.type === "hold" && note.durationUs <= 0) continue;
    const key = `${note.laneStart}:${note.laneSpan}`;
    const group = groups.get(key) ?? [];
    group.push(note);
    groups.set(key, group);
  }
  const witnesses = new Map<string, GroundConflictWitness>();
  for (const group of groups.values()) {
    group.sort((left, right) => left.timeUs - right.timeUs || left.id.localeCompare(right.id));
    const active: GroundNote[] = [];
    for (const note of group) {
      for (let index = active.length - 1; index >= 0; index -= 1) {
        const previous = active[index];
        if ((previous.type === "hold" && previous.timeUs + previous.durationUs <= note.timeUs)
          || (previous.type === "tap" && previous.timeUs !== note.timeUs)) {
          active.splice(index, 1);
        }
      }
      for (const previous of active) {
        if (groundNotesTimeOverlap(previous, note)) appendWitness(witnesses, [previous.id, note.id]);
      }
      active.push(note);
    }
  }
  return [...witnesses.values()];
}

export function groundConflictWitnesses(notes: readonly NoteV1[]): GroundConflictWitness[] {
  const ground = notes.filter(
    (note): note is GroundNote => note.type === "tap" || note.type === "hold",
  );
  return sameRangeConflictWitnesses(ground);
}

export function hasGroundConflict(notes: readonly NoteV1[]): boolean {
  return groundConflictWitnesses(notes).length > 0;
}

export function firstGroundConflict(notes: readonly NoteV1[]): GroundConflictWitness | undefined {
  return groundConflictWitnesses(notes)[0];
}

export function resizeGroundSpan(
  note: GroundNote,
  edge: GroundResizeEdge,
  requestedBoundary: number,
): { laneStart: number; laneSpan: number } | undefined {
  if (!Number.isFinite(requestedBoundary)
    || note.laneStart < 1
    || note.laneStart + note.laneSpan > 5
    || note.laneSpan < 1) return undefined;
  const left = note.laneStart;
  const right = note.laneStart + note.laneSpan;
  if (edge === "left") {
    const nextLeft = clamp(Math.round(requestedBoundary), 1, right - 1);
    return { laneStart: nextLeft, laneSpan: right - nextLeft };
  }
  const nextRight = clamp(Math.round(requestedBoundary), left + 1, 5);
  return { laneStart: left, laneSpan: nextRight - left };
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

function normalizedParts(value: Rational): { numerator: bigint; denominator: bigint } {
  const normalized = rational(value.numerator, value.denominator);
  return {
    numerator: BigInt(normalized.numerator),
    denominator: BigInt(normalized.denominator),
  };
}

function ceilPositive(numerator: bigint, denominator: bigint): bigint {
  return (numerator + denominator - 1n) / denominator;
}

function floorDivision(numerator: bigint, denominator: bigint): bigint {
  return numerator >= 0n
    ? numerator / denominator
    : -ceilPositive(-numerator, denominator);
}

function ceilDivision(numerator: bigint, denominator: bigint): bigint {
  return -floorDivision(-numerator, denominator);
}

function centerUnitRange(
  width: Rational,
  resolution = SKY_CENTER_RESOLUTION,
): { minimum: number; maximum: number } | undefined {
  if (compareRational(width, ZERO_RATIONAL) <= 0 || compareRational(width, ONE_RATIONAL) > 0) {
    return undefined;
  }
  const normalized = normalizedParts(width);
  const scale = BigInt(resolution);
  const denominator = 2n * normalized.denominator;
  const minimum = ceilPositive(normalized.numerator * scale, denominator);
  const maximum = ((2n * normalized.denominator - normalized.numerator) * scale) / denominator;
  return { minimum: Number(minimum), maximum: Number(maximum) };
}

function skyPointFromUnits(leftUnits: number, rightUnits: number): SkyAreaPoint {
  return {
    center: rational(leftUnits + rightUnits, SKY_COORDINATE_RESOLUTION * 2),
    width: rational(rightUnits - leftUnits, SKY_COORDINATE_RESOLUTION),
  };
}

function roundFractionToInteger(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) throw new Error("Rational denominator must be positive");
  if (numerator >= 0n) return (2n * numerator + denominator) / (2n * denominator);
  return -((2n * -numerator + denominator) / (2n * denominator));
}

function roundRationalToInteger(value: Rational, scale: number): bigint {
  const normalized = normalizedParts(value);
  return roundFractionToInteger(
    normalized.numerator * BigInt(scale),
    normalized.denominator,
  );
}

function clampBigInt(value: bigint, minimum: bigint, maximum: bigint): bigint {
  return value < minimum ? minimum : value > maximum ? maximum : value;
}

function absBigInt(value: bigint): bigint {
  return value < 0n ? -value : value;
}

function gridUnitWithMatchingEndpointParity(
  requested: bigint,
  fixed: bigint,
  minimum: bigint,
  maximum: bigint,
): bigint {
  const clamped = clampBigInt(requested, minimum, maximum);
  if ((clamped + fixed) % 2n === 0n) return clamped;
  const lower = clamped - 1n;
  const upper = clamped + 1n;
  const lowerValid = lower >= minimum;
  const upperValid = upper <= maximum;
  if (!lowerValid) return upperValid ? upper : clamped;
  if (!upperValid) return lower;
  return absBigInt(requested - lower) <= absBigInt(requested - upper) ? lower : upper;
}

function minimumSkyWidthUnits(minimumWidth: number, denominator: SkyHorizontalDenominator): bigint {
  const safeMinimumWidth = Number.isFinite(minimumWidth)
    ? clamp(minimumWidth, Number.EPSILON, 1)
    : SKY_MIN_WIDTH;
  return BigInt(clamp(Math.ceil(safeMinimumWidth * denominator), 1, denominator));
}

function skyPointFromGridValues(
  centerUnits: bigint,
  widthUnits: bigint,
  denominator: SkyHorizontalDenominator,
  minimumWidth: number,
): SkyAreaPoint {
  const denominatorUnits = BigInt(denominator);
  const minimumWidthValue = minimumSkyWidthUnits(minimumWidth, denominator);
  const width = clampBigInt(widthUnits, minimumWidthValue, denominatorUnits);
  const minimumCenter = ceilDivision(width, 2n);
  const maximumCenter = floorDivision(2n * denominatorUnits - width, 2n);
  const center = clampBigInt(centerUnits, minimumCenter, maximumCenter);
  return {
    center: rationalWithDenominator(Number(center), denominator),
    width: rationalWithDenominator(Number(width), denominator),
  };
}

/** Quantizes a SKY point while retaining the selected native denominator. */
export function snapSkyPointToDenominator(
  point: SkyAreaPoint,
  denominator: number,
  minimumWidth = SKY_MIN_WIDTH,
): SkyAreaPoint {
  const grid = normalizeSkyHorizontalDenominator(denominator);
  return skyPointFromGridValues(
    roundRationalToInteger(point.center, grid),
    roundRationalToInteger(point.width, grid),
    grid,
    minimumWidth,
  );
}

function skyPointFromGridBounds(
  leftUnits: bigint,
  rightUnits: bigint,
  denominator: SkyHorizontalDenominator,
  minimumWidth: number,
): SkyAreaPoint {
  const left = leftUnits < 0n ? 0n : leftUnits > BigInt(denominator) ? BigInt(denominator) : leftUnits;
  const right = rightUnits < left ? left : rightUnits > BigInt(denominator) ? BigInt(denominator) : rightUnits;
  return skyPointFromGridValues(
    roundFractionToInteger(left + right, 2n),
    right - left,
    denominator,
    minimumWidth,
  );
}

export function skyPointFromBounds(left: number, right: number): SkyAreaPoint {
  if (!Number.isFinite(left) || !Number.isFinite(right)) {
    throw new Error("SKY boundaries must be finite");
  }
  return skyPointFromUnits(
    Math.round(left * SKY_COORDINATE_RESOLUTION),
    Math.round(right * SKY_COORDINATE_RESOLUTION),
  );
}

export function skyPointBoundsWithinTrack(point: SkyAreaPoint): boolean {
  const center = normalizedParts(point.center);
  const width = normalizedParts(point.width);
  const commonLeft = 2n * center.numerator * width.denominator
    - width.numerator * center.denominator;
  const commonRight = 2n * center.numerator * width.denominator
    + width.numerator * center.denominator;
  const fullTrack = 2n * center.denominator * width.denominator;
  return commonLeft >= 0n && commonRight <= fullTrack;
}

export function quantizedSkyCenter(center: number, width: Rational): Rational {
  if (!Number.isFinite(center)) throw new Error("SKY center must be finite");
  const range = centerUnitRange(width);
  if (!range) return rationalFromFloat(center, SKY_CENTER_RESOLUTION);
  const units = clamp(
    Math.round(center * SKY_CENTER_RESOLUTION),
    range.minimum,
    range.maximum,
  );
  return rational(units, SKY_CENTER_RESOLUTION);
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

interface SkyGridMoveOrigin {
  center: bigint;
  width: bigint;
  minimumCenter: bigint;
  maximumCenter: bigint;
}

function directedGridOrigin(center: Rational, grid: SkyHorizontalDenominator, direction: -1 | 1): bigint {
  const { numerator, denominator } = normalizedParts(center);
  const scaled = numerator * BigInt(grid);
  return direction > 0 ? floorDivision(scaled, denominator) : ceilDivision(scaled, denominator);
}

/**
 * Grid origin of a fixed-denominator SKY move. The width snaps to its nearest unit, while an
 * off-grid centre starts from the grid line behind it in the movement direction; one step
 * therefore reaches the adjacent grid line instead of skipping the nearest one.
 */
function skyGridMoveOrigin(
  point: SkyAreaPoint,
  grid: SkyHorizontalDenominator,
  direction: -1 | 1,
): SkyGridMoveOrigin {
  const width = BigInt(snapSkyPointToDenominator(point, grid).width.numerator);
  const minimumCenter = ceilDivision(width, 2n);
  const maximumCenter = floorDivision(2n * BigInt(grid) - width, 2n);
  const directedCenter = directedGridOrigin(point.center, grid, direction);
  return {
    center: clampBigInt(directedCenter, minimumCenter, maximumCenter),
    width,
    minimumCenter,
    maximumCenter,
  };
}

/**
 * Returns the shared SKY translation for a selection. With a horizontal denominator the
 * request is quantized to whole grid steps: less than half a step keeps the source geometry,
 * and every other result lands on the discrete grid rather than following the pointer.
 */
export function clampedSkyPointTranslation(
  points: readonly SkyAreaPoint[],
  requestedDelta: number,
  horizontalDenominator?: number,
): number {
  if (points.length === 0 || !Number.isFinite(requestedDelta)) return 0;
  if (horizontalDenominator !== undefined) {
    const grid = normalizeSkyHorizontalDenominator(horizontalDenominator);
    const requestedDeltaUnits = Math.round(requestedDelta * grid);
    if (!Number.isSafeInteger(requestedDeltaUnits) || requestedDeltaUnits === 0) return 0;
    const direction = requestedDeltaUnits > 0 ? 1 : -1;
    let minimumDeltaUnits: bigint | undefined;
    let maximumDeltaUnits: bigint | undefined;
    for (const point of points) {
      const origin = skyGridMoveOrigin(point, grid, direction);
      const pointMinimum = origin.minimumCenter - origin.center;
      const pointMaximum = origin.maximumCenter - origin.center;
      minimumDeltaUnits = minimumDeltaUnits === undefined
        || pointMinimum > minimumDeltaUnits ? pointMinimum : minimumDeltaUnits;
      maximumDeltaUnits = maximumDeltaUnits === undefined
        || pointMaximum < maximumDeltaUnits ? pointMaximum : maximumDeltaUnits;
    }
    if (minimumDeltaUnits === undefined
      || maximumDeltaUnits === undefined
      || minimumDeltaUnits > maximumDeltaUnits) return 0;
    const requestedUnits = BigInt(requestedDeltaUnits);
    const clampedUnits = requestedUnits < minimumDeltaUnits
      ? minimumDeltaUnits
      : requestedUnits > maximumDeltaUnits ? maximumDeltaUnits : requestedUnits;
    const safeMaximum = BigInt(Number.MAX_SAFE_INTEGER);
    if (clampedUnits < -safeMaximum || clampedUnits > safeMaximum) return 0;
    return Number(clampedUnits) / grid;
  }
  const requestedDeltaUnits = Math.round(requestedDelta * SKY_CENTER_RESOLUTION);
  if (!Number.isSafeInteger(requestedDeltaUnits)) return 0;
  const scale = BigInt(SKY_CENTER_RESOLUTION);
  let minimumDeltaUnits: bigint | undefined;
  let maximumDeltaUnits: bigint | undefined;
  for (const point of points) {
    if (compareRational(point.width, ZERO_RATIONAL) <= 0
      || compareRational(point.width, ONE_RATIONAL) > 0) return 0;
    const center = normalizedParts(point.center);
    const width = normalizedParts(point.width);
    const denominator = 2n * center.denominator * width.denominator;
    const minimumNumerator = width.numerator * center.denominator
      - 2n * center.numerator * width.denominator;
    const maximumNumerator = 2n * center.denominator * width.denominator
      - width.numerator * center.denominator
      - 2n * center.numerator * width.denominator;
    const pointMinimum = ceilDivision(minimumNumerator * scale, denominator);
    const pointMaximum = floorDivision(maximumNumerator * scale, denominator);
    minimumDeltaUnits = minimumDeltaUnits === undefined
      || pointMinimum > minimumDeltaUnits ? pointMinimum : minimumDeltaUnits;
    maximumDeltaUnits = maximumDeltaUnits === undefined
      || pointMaximum < maximumDeltaUnits ? pointMaximum : maximumDeltaUnits;
  }
  if (minimumDeltaUnits === undefined
    || maximumDeltaUnits === undefined
    || minimumDeltaUnits > maximumDeltaUnits) return 0;
  const requestedUnits = BigInt(requestedDeltaUnits);
  const clampedUnits = requestedUnits < minimumDeltaUnits
    ? minimumDeltaUnits
    : requestedUnits > maximumDeltaUnits ? maximumDeltaUnits : requestedUnits;
  const safeMaximum = BigInt(Number.MAX_SAFE_INTEGER);
  if (clampedUnits < -safeMaximum || clampedUnits > safeMaximum) return 0;
  const delta = rational(Number(clampedUnits), SKY_CENTER_RESOLUTION);
  try {
    for (const point of points) addRational(point.center, delta);
  } catch {
    return 0;
  }
  return Number(clampedUnits) / SKY_CENTER_RESOLUTION;
}

export function translatedSkyCenter(center: Rational, delta: number): Rational {
  const deltaUnits = Math.round(delta * SKY_CENTER_RESOLUTION);
  if (!Number.isSafeInteger(deltaUnits)) throw new Error("SKY translation must use safe coordinate units");
  return addRational(center, rational(deltaUnits, SKY_CENTER_RESOLUTION));
}

/** A centre handle snaps only the centre. Its legal grid lines depend on the exact source width. */
export function movedSkyAreaEndpointCenter(
  point: SkyAreaPoint,
  requestedDelta: number,
  horizontalDenominator?: number,
): Rational {
  if (horizontalDenominator === undefined) {
    const delta = clampedSkyPointTranslation([point], requestedDelta);
    return delta === 0 ? point.center : translatedSkyCenter(point.center, delta);
  }
  const grid = normalizeSkyHorizontalDenominator(horizontalDenominator);
  const steps = Math.round(requestedDelta * grid);
  if (!Number.isSafeInteger(steps) || steps === 0) return point.center;
  const range = centerUnitRange(point.width, grid);
  if (!range) return point.center;
  const origin = directedGridOrigin(point.center, grid, steps > 0 ? 1 : -1);
  const next = clampBigInt(origin + BigInt(steps), BigInt(range.minimum), BigInt(range.maximum));
  // An off-grid endpoint against an edge may have no legal grid line in this direction.
  if (steps > 0 ? next <= origin : next >= origin) return point.center;
  return rationalWithDenominator(Number(next), grid);
}

/**
 * Translates a SKY point by whole steps of a shared fixed-denominator horizontal grid.
 * A zero-step move keeps the exact source point.
 */
export function translatedSkyPoint(
  point: SkyAreaPoint,
  delta: number,
  denominator: number,
): SkyAreaPoint {
  const grid = normalizeSkyHorizontalDenominator(denominator);
  const deltaUnits = Math.round(delta * grid);
  if (!Number.isSafeInteger(deltaUnits) || deltaUnits === 0) return point;
  const origin = skyGridMoveOrigin(point, grid, deltaUnits > 0 ? 1 : -1);
  return skyPointFromGridValues(
    origin.center + BigInt(deltaUnits),
    origin.width,
    grid,
    SKY_MIN_WIDTH,
  );
}

export function noteSkyBounds(note: FlickNote | SkyAreaNote): SkyBounds[] {
  if (note.type === "flick") return [skyBounds(note.center, note.width)];
  return note.segments.flatMap((segment) => [
    skyBounds(segment.start.center, segment.start.width),
    skyBounds(segment.end.center, segment.end.width),
  ]);
}

export function noteSkyPoints(note: FlickNote | SkyAreaNote): SkyAreaPoint[] {
  if (note.type === "flick") return [{ center: note.center, width: note.width }];
  return note.segments.flatMap((segment) => [segment.start, segment.end]);
}

export function resizeSkyPoint(
  point: SkyAreaPoint,
  edge: "left" | "right",
  requestedEdge: number,
  minimumWidth = SKY_MIN_WIDTH,
  horizontalDenominator?: number,
): SkyAreaPoint {
  if (horizontalDenominator !== undefined) {
    const grid = normalizeSkyHorizontalDenominator(horizontalDenominator);
    const snapped = snapSkyPointToDenominator(point, grid, minimumWidth);
    if (!Number.isFinite(requestedEdge)) return snapped;
    const center = BigInt(snapped.center.numerator);
    const width = BigInt(snapped.width.numerator);
    const minimumWidthValue = minimumSkyWidthUnits(minimumWidth, grid);
    const requestedUnits = BigInt(Math.round(clamp(requestedEdge, 0, 1) * grid));
    if (edge === "left") {
      const fixedUnits = clampBigInt(
        roundFractionToInteger(2n * center + width, 2n),
        minimumWidthValue,
        BigInt(grid),
      );
      const movingUnits = clampBigInt(
        gridUnitWithMatchingEndpointParity(
          requestedUnits,
          fixedUnits,
          0n,
          fixedUnits - minimumWidthValue,
        ),
        0n,
        fixedUnits - minimumWidthValue,
      );
      return skyPointFromGridBounds(movingUnits, fixedUnits, grid, minimumWidth);
    }
    const fixedUnits = clampBigInt(
      roundFractionToInteger(2n * center - width, 2n),
      0n,
      BigInt(grid) - minimumWidthValue,
    );
    const movingUnits = clampBigInt(
      gridUnitWithMatchingEndpointParity(
        requestedUnits,
        fixedUnits,
        fixedUnits + minimumWidthValue,
        BigInt(grid),
      ),
      fixedUnits + minimumWidthValue,
      BigInt(grid),
    );
    return skyPointFromGridBounds(fixedUnits, movingUnits, grid, minimumWidth);
  }
  const bounds = skyBounds(point.center, point.width);
  const safeMinimumWidth = clamp(minimumWidth, Number.EPSILON, 1);
  const minimumWidthUnits = clamp(
    Math.ceil(safeMinimumWidth * SKY_COORDINATE_RESOLUTION),
    1,
    SKY_COORDINATE_RESOLUTION,
  );
  const requestedUnits = Math.round(
    clamp(requestedEdge, 0, 1) * SKY_COORDINATE_RESOLUTION,
  );
  if (edge === "left") {
    const fixedUnits = clamp(
      Math.round(clamp(bounds.right, 0, 1) * SKY_COORDINATE_RESOLUTION),
      minimumWidthUnits,
      SKY_COORDINATE_RESOLUTION,
    );
    const movingUnits = clamp(requestedUnits, 0, fixedUnits - minimumWidthUnits);
    return skyPointFromUnits(movingUnits, fixedUnits);
  }
  const fixedUnits = clamp(
    Math.round(clamp(bounds.left, 0, 1) * SKY_COORDINATE_RESOLUTION),
    0,
    SKY_COORDINATE_RESOLUTION - minimumWidthUnits,
  );
  const movingUnits = clamp(
    requestedUnits,
    fixedUnits + minimumWidthUnits,
    SKY_COORDINATE_RESOLUTION,
  );
  return skyPointFromUnits(fixedUnits, movingUnits);
}

/** Resizes a SKY point around a fixed centre; the selected edge only chooses the drag side. */
export function resizeSkyWidthSymmetric(
  point: SkyAreaPoint,
  edge: "left" | "right",
  requestedEdge: number,
  minimumWidth = SKY_MIN_WIDTH,
  horizontalDenominator?: number,
): SkyAreaPoint {
  const safeMinimumWidth = Number.isFinite(minimumWidth)
    ? clamp(minimumWidth, Number.EPSILON, 1)
    : SKY_MIN_WIDTH;

  if (horizontalDenominator !== undefined) {
    const grid = normalizeSkyHorizontalDenominator(horizontalDenominator);
    const snapped = snapSkyPointToDenominator(point, grid, safeMinimumWidth);
    if (!Number.isFinite(requestedEdge)) return snapped;

    const denominatorUnits = BigInt(grid);
    const centerUnits = BigInt(snapped.center.numerator);
    const center = Number(centerUnits) / grid;
    const pointer = clamp(requestedEdge, 0, 1);
    const distance = edge === "left"
      ? Math.max(0, center - pointer)
      : Math.max(0, pointer - center);
    const requestedWidthUnits = BigInt(Math.round(distance * 2 * grid));
    const maximumWidthUnits = 2n * (
      centerUnits < denominatorUnits - centerUnits
        ? centerUnits
        : denominatorUnits - centerUnits
    );
    const minimumWidthUnitsValue = minimumSkyWidthUnits(safeMinimumWidth, grid);
    const widthUnits = clampBigInt(
      requestedWidthUnits,
      minimumWidthUnitsValue,
      maximumWidthUnits,
    );
    return skyPointFromGridValues(centerUnits, widthUnits, grid, safeMinimumWidth);
  }

  if (!Number.isFinite(requestedEdge)) return point;
  let centerValue = rationalToNumber(point.center);
  if (!Number.isFinite(centerValue)) return point;
  centerValue = clamp(centerValue, 0, 1);
  let center = point.center;
  const minimumWidthUnitsValue = clamp(
    Math.ceil(safeMinimumWidth * SKY_COORDINATE_RESOLUTION),
    1,
    SKY_COORDINATE_RESOLUTION,
  );
  let maximumWidthUnits = Math.floor(
    2 * Math.min(centerValue, 1 - centerValue) * SKY_COORDINATE_RESOLUTION,
  );
  if (maximumWidthUnits < minimumWidthUnitsValue) {
    center = quantizedSkyCenter(
      centerValue,
      rational(minimumWidthUnitsValue, SKY_COORDINATE_RESOLUTION),
    );
    centerValue = rationalToNumber(center);
    maximumWidthUnits = Math.floor(
      2 * Math.min(centerValue, 1 - centerValue) * SKY_COORDINATE_RESOLUTION,
    );
  }
  const pointer = clamp(requestedEdge, 0, 1);
  const distance = edge === "left"
    ? Math.max(0, centerValue - pointer)
    : Math.max(0, pointer - centerValue);
  const widthUnits = clamp(
    Math.round(distance * 2 * SKY_COORDINATE_RESOLUTION),
    minimumWidthUnitsValue,
    Math.max(minimumWidthUnitsValue, maximumWidthUnits),
  );
  return {
    center,
    width: rational(widthUnits, SKY_COORDINATE_RESOLUTION),
  };
}
