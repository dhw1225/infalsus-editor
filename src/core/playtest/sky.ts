import {
  initialSkyAreaSafetyState, skyAreaBoundsAt,
  updateSkyAreaSafety, type SkyAreaSafetyState,
} from "../skyArea";
import { SKY_SCALE, type SkySpan } from "./rules";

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

  move(x: number, fromX: number): void {
    const { state, span } = this;
    if (!span.previous && state.timeUs === span.segment.startUs && !state.safety.broken) {
      const { left, right } = skyAreaBoundsAt(span.segment, state.timeUs);
      if (Math.min(x, fromX) <= right * SKY_SCALE && Math.max(x, fromX) >= left * SKY_SCALE) {
        state.linked = true;
      }
    }
    touch(state, edges(span, state.timeUs, x) === 3);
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
}
