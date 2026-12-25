import {
  initialSkyAreaSafetyState, SKY_AREA_SAFE_DURATION_US, skyAreaBoundsAt,
  updateSkyAreaSafety, type SkyAreaSafetyState,
} from "../skyArea";
import type { SkyAreaSegment } from "../types";
import { intersectsSweep, SKY_SCALE, type PlayRange, type SkySpan } from "./rules";

/** Equal edges are playable. Allow the same conversion noise on each
 * side as the core's closed point-in-band comparison, in SKY units. */
export function emptyFieldBand({ left, right }: { left: number; right: number }, tolerance = 0) {
  return left - tolerance > right + tolerance + 2e-14;
}

/** Report a crossing only if there is an integer chart instant in this
 * practice cut with no horizontal contact even after the allowance.
 * On the open segment any ratio of two different easing derivatives
 * (constant, sine, cosine) is monotone. Width has at most one interior
 * extremum. Check both ends first, then search for an interior minimum. */
export function hasEmptyCrossSection(segment: SkyAreaSegment, range?: PlayRange) {
  if (segment.leftEasing === segment.rightEasing) return false;
  let a = Math.max(range?.startUs ?? -Infinity, segment.startUs);
  let b = Math.min(range ? range.endUs - 1 : Infinity, segment.endUs);
  if (a > b || !Number.isSafeInteger(a) || !Number.isSafeInteger(b)) return false;
  const at = (t: number) => skyAreaBoundsAt(segment, t, true);
  const start = at(a);
  const end = at(b);
  if (emptyFieldBand(start) || emptyFieldBand(end)) return true;
  if (Math.max(start.left, end.left) <= Math.min(start.right, end.right)) return false;
  while (b - a > 3) {
    const step = Math.floor((b - a) / 3);
    const x = at(a + step), y = at(b - step);
    if (emptyFieldBand(x) || emptyFieldBand(y)) return true;
    if (x.right - x.left < y.right - y.left) b -= step;
    else a += step;
  }
  for (let t = a; t <= b; t++) if (emptyFieldBand(at(t))) return true;
  return false;
}

export interface SkyStatus {
  timeUs: number;
  inside: boolean;
  linked: boolean;
  safety: SkyAreaSafetyState;
}

// The pointer is sampled and held. Each independently eased edge is monotone
// on one segment, even when the area starts and ends on opposite sides of x.
function edges(span: SkySpan, timeUs: number, x: number): number {
  const { left, right } = skyAreaBoundsAt(span.segment, timeUs, true);
  // Only suppress floating arithmetic noise at equality (far below one input unit).
  return (x >= left * SKY_SCALE - 1e-8 ? 1 : 0) | (x <= right * SKY_SCALE + 1e-8 ? 2 : 0);
}

function firstChange(span: SkySpan, start: number, end: number, x: number, mask: number, initial: number): number {
  let low = start;
  let high = end;
  while (low + 1 < high) {
    const mid = low + Math.floor((high - low) / 2);
    if (((edges(span, mid, x) ^ initial) & mask) === 0) low = mid;
    else high = mid;
  }
  return high;
}

function nextBoundary(span: SkySpan, start: number, end: number, x: number): number {
  const first = edges(span, start, x);
  const changes = first ^ edges(span, end, x);
  const left = changes & 1 ? firstChange(span, start, end, x, 1, first) : end;
  const right = changes & 2 ? firstChange(span, start, end, x, 2, first) : end;
  return Math.min(left, right);
}

function elapse(status: SkyStatus, to: number): void {
  const elapsed = to - status.timeUs;
  if (elapsed <= 0) return;
  const before = status.safety;
  const crossed = before.broken || (!status.inside && elapsed >= Math.ceil(before.remainingSafeUs / 2));
  status.safety = updateSkyAreaSafety(before, elapsed, status.inside);
  if (crossed) status.linked = false;
  // At an exact unlock the endpoint position (possibly a new input) decides.
  if (status.inside && elapsed > before.remainingForcedMissUs) status.linked = true;
  status.timeUs = to;
}

function touch(status: SkyStatus, inside: boolean): void {
  status.inside = inside;
  if (!status.safety.broken && inside) status.linked = true;
}

export class SkyTrack {
  readonly state: SkyStatus;

  constructor(readonly span: SkySpan, x: number, previous?: SkyStatus) {
    const { startUs } = span;
    const gap = previous ? Math.max(0, startUs - previous.timeUs) : 0;
    const safety = previous
      ? updateSkyAreaSafety(previous.safety, gap, false, false)
      : initialSkyAreaSafetyState();
    this.state = { timeUs: startUs, inside: false, linked: previous?.linked ?? false, safety };
    touch(this.state, edges(span, startUs, x) === 3);
  }

  position(x: number): void {
    touch(this.state, edges(this.span, this.state.timeUs, x) === 3);
  }

  move(x: number, fromX: number): void {
    const { state, span } = this;
    if (!span.previous && state.timeUs === span.segment.startUs && !state.safety.broken) {
      const { left, right } = skyAreaBoundsAt(span.segment, state.timeUs);
      if (intersectsSweep(left * SKY_SCALE, right * SKY_SCALE, x, fromX)) {
        state.linked = true;
      }
    }
    this.position(x);
  }

  /** Split a time jump at both edge crossings rather than sampling once per frame. */
  advance(to: number, x: number, status = this.state): SkyStatus {
    to = Math.min(to, this.span.endUs);
    if (to <= status.timeUs) return status;
    const start = status.timeUs;
    const first = edges(this.span, start, x);
    const last = edges(this.span, to, x);
    const changes = first ^ last;
    if (changes) {
      const left = changes & 1 ? firstChange(this.span, start, to, x, 1, first) : to;
      const right = changes & 2 ? firstChange(this.span, start, to, x, 2, first) : to;
      const a = Math.min(left, right);
      const b = Math.max(left, right);
      elapse(status, a);
      touch(status, edges(this.span, a, x) === 3);
      if (a !== b) {
        elapse(status, b);
        touch(status, last === 3);
      }
    }
    elapse(status, to);
    touch(status, last === 3);
    return status;
  }

  at(timeUs: number, x: number): SkyStatus {
    return this.advance(timeUs, x, { ...this.state });
  }

  /** While a Field sample is awaiting its first link, cap the next simulation
   * step at the earliest possible moving-edge crossing or safety exhaustion.
   * No rendering horizon enters this calculation. */
  nextEntryCheck(limit: number, x: number): number {
    const { timeUs, safety } = this.state;
    const forcedAt = timeUs + Math.ceil(safety.remainingSafeUs / 2);
    return nextBoundary(this.span, timeUs, Math.min(limit, this.span.endUs, forcedAt), x);
  }

  /** Trace only. Preserve the exact entry, departure and penalty boundaries
   * between display samples, including the discontinuous refill at unlock. */
  traceUntil(to: number, x: number, sample: (timeUs: number) => void): void {
    to = Math.min(to, this.span.endUs);
    while (this.state.timeUs < to) {
      const { timeUs, inside, safety } = this.state;
      const untilChange = safety.remainingForcedMissUs || (inside
        ? SKY_AREA_SAFE_DURATION_US - safety.remainingSafeUs : Math.ceil(safety.remainingSafeUs / 2));
      const limit = untilChange > 0 ? Math.min(to, timeUs + untilChange) : to;
      const next = nextBoundary(this.span, timeUs, limit, x);
      if (next - timeUs === safety.remainingForcedMissUs && next > timeUs + 1) {
        this.advance(next - 1, x);
        sample(next - 1);
      }
      this.advance(next, x);
      if (next < to) sample(next);
    }
  }
}
