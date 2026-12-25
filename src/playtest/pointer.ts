import { relativeMotion } from "../core/playtest/motion";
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
  let samples: PointerEvent[] | undefined;
  try {
    samples = event.getCoalescedEvents?.();
  } catch {
    // A WebView can expose the API but disallow it for this input source.
  }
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
  private residue = 0;
  private latestAbsoluteUs = -Infinity;

  constructor(readonly sensitivity: number) {}

  get x() { return this.last; }
  get rawX() { return this.raw; }
  reset(x = SKY_SCALE / 2): void {
    this.raw = this.last = x;
    this.residue = 0;
    this.latestAbsoluteUs = -Infinity;
  }

  sample(
    event: MouseSample, timeUs: number, deviceUs: number, relative: boolean, bounds: PointerBounds,
  ): Motion | undefined {
    if (!(bounds.right > bounds.left)) return undefined;
    if (relative) {
      const delta = event.movementX * this.sensitivity * bounds.fitScale * SKY_SCALE / 2_000;
      const motion = relativeMotion(timeUs, deviceUs, this.raw, this.residue, delta);
      if (!motion) return undefined;
      this.raw = motion.rawX ?? motion.x;
      this.last = motion.x;
      this.residue = motion.endResidue ?? 0;
      return motion;
    }
    const measured = Math.round((event.clientX - bounds.left) * SKY_SCALE / (bounds.right - bounds.left));
    if (!Number.isSafeInteger(measured)) return undefined;
    const x = Math.max(0, Math.min(SKY_SCALE, measured));
    const dx = x - this.last;
    // A late absolute packet changes its neighbours, not the origin of
    // the next live event.
    if (timeUs >= this.latestAbsoluteUs) {
      this.raw = this.last = x;
      this.residue = 0;
      this.latestAbsoluteUs = timeUs;
    }
    return { kind: "move", timeUs, deviceUs, x, dx };
  }
}
