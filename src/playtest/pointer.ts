import { SKY_SCALE, type Motion } from "../core/playtest/rules";

export interface PointerBounds {
  left: number;
  right: number;
  /** The fitted 16:9 area can be smaller than the window on ultrawide screens. */
  fitScale: number;
}

export interface MouseSample {
  clientX: number;
  movementX: number;
  timeStamp: number;
}

export function coalesced(event: PointerEvent): MouseSample[] {
  const samples = event.getCoalescedEvents?.();
  if (!samples?.length) return [event];
  // The outer pointermove is the aggregate of the delivered samples.
  for (let i = 1; i < samples.length; i++) {
    if (samples[i].timeStamp < samples[i - 1].timeStamp) {
      return samples.slice().sort((a, b) => a.timeStamp - b.timeStamp);
    }
  }
  return samples;
}

/** Normalize in CSS pixels. Coordinates leave the adapter as rationals over one million. */
export class PointerSampler {
  private raw = SKY_SCALE / 2;
  private last = SKY_SCALE / 2;

  constructor(readonly sensitivity: number) {}

  get x() { return this.last; }
  reset(x = SKY_SCALE / 2): void {
    this.raw = this.last = x;
  }

  sample(
    event: MouseSample, timeUs: number, deviceUs: number, relative: boolean, bounds: PointerBounds,
  ): Motion | undefined {
    if (!(bounds.right > bounds.left)) return undefined;
    const old = this.raw;
    const next = relative
      ? old + event.movementX * this.sensitivity * bounds.fitScale * SKY_SCALE / 2_000
      : (event.clientX - bounds.left) * SKY_SCALE / (bounds.right - bounds.left);
    if (!Number.isFinite(next)) return undefined;
    const x = Math.max(0, Math.min(SKY_SCALE, Math.round(next)));
    const dx = relative ? Math.round(next) - Math.round(old) : x - this.last;
    this.raw = relative ? next : x;
    this.last = x;
    return { kind: "move", timeUs, deviceUs, x, dx };
  }
}
