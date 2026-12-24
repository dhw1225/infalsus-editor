import { FLICK_WINDOWS_US } from "../sampling";
import { FLICK_MIN_PPM, intersectsSweep, type Motion, type Target } from "./rules";

export type Flick = Extract<Target, { family: "flick" }>;
export type Sweep = "outside" | "no-motion" | "direction" | "hit";

/** A deque of monotone runs. All notes can inspect a sweep without consuming it. */
export class SwipeHistory {
  private samples: Motion[] = [];
  private offset = 0;
  private dx = 0;
  private observed?: Motion;
  // A chart-time probe can temporarily age a sample out of the window.
  // A later device packet has the authoritative elapsed time, even when
  // mapped into this very same chart instant after a clock adjustment.
  private probeUs?: number;
  private probeOffset = 0;
  private probeDx = 0;
  private readonly windowUs: number;

  constructor(private readonly rate: number) {
    this.windowUs = Math.round(FLICK_WINDOWS_US.movementHistory * rate);
  }

  get latestUs() { return this.size ? this.samples.at(-1)?.timeUs : undefined; }
  get size() { return this.samples.length - this.probeOffset; }

  snapshot() {
    return { samples: this.samples.slice(this.offset), observed: this.observed, probeUs: this.probeUs };
  }

  restore({ samples, observed, probeUs }: ReturnType<SwipeHistory["snapshot"]>): void {
    this.clear();
    this.samples = samples.slice();
    this.dx = samples.reduce((sum, input) => sum + input.dx, 0);
    this.observed = observed;
    if (probeUs !== undefined) this.project(probeUs);
  }

  origin(timeUs: number, x: number): number {
    this.project(timeUs);
    return x - this.probeDx;
  }

  clear(): void {
    this.samples.length = 0;
    this.offset = 0;
    this.dx = 0;
    this.observed = undefined;
    this.probeUs = undefined;
    this.probeOffset = 0;
    this.probeDx = 0;
  }

  push(input: Motion): void {
    if (input.dx) {
      if (Math.sign(input.dx) !== Math.sign(this.dx)) this.clear();
      this.samples.push(input);
      this.dx += input.dx;
    }
    this.observed = input;
    this.probeUs = undefined;
    this.project(input.timeUs);
    // Only an actual observation permanently retires the expired prefix.
    this.offset = this.probeOffset;
    this.dx = this.probeDx;
    if (this.offset === this.samples.length) this.clear();
    else if (this.offset >= 256 && this.offset * 2 >= this.samples.length) {
      this.samples = this.samples.slice(this.offset);
      this.offset = this.probeOffset = 0;
    }
  }

  private project(timeUs: number): void {
    if (!this.samples.length || this.probeUs === timeUs) return;
    if (this.probeUs === undefined || timeUs < this.probeUs) {
      this.probeOffset = this.offset;
      this.probeDx = this.dx;
    }
    this.probeUs = timeUs;
    while (this.probeOffset < this.samples.length) {
      const sample = this.samples[this.probeOffset];
      const current = this.observed;
      // A smoothed audio-clock mapping can move slightly between two DOM
      // batches. Prefer actual elapsed device time. For probes between
      // samples, convert only the remaining part of the window to chart time.
      if (current?.deviceUs !== undefined && sample.deviceUs !== undefined && current.deviceUs >= sample.deviceUs) {
        const remaining = FLICK_WINDOWS_US.movementHistory - (current.deviceUs - sample.deviceUs);
        if (remaining >= 0 && timeUs - current.timeUs <= Math.round(remaining * this.rate)) break;
      } else if (timeUs - sample.timeUs <= this.windowUs) break;
      this.probeDx -= this.samples[this.probeOffset++].dx;
    }
  }

  match(target: Flick, timeUs: number, x: number): Sweep {
    const from = this.origin(timeUs, x);
    if (Math.abs(this.probeDx) <= FLICK_MIN_PPM) return "no-motion";
    if (!intersectsSweep(target.left, target.right, from, x)) return "outside";
    return (this.probeDx > 0) === (target.note.direction === "right") ? "hit" : "direction";
  }
}
