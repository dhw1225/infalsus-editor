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
  private readonly windowUs: number;

  constructor(private readonly rate: number) {
    this.windowUs = Math.round(FLICK_WINDOWS_US.movementHistory * rate);
  }

  get latestUs() { return this.samples.at(-1)?.timeUs; }
  get size() { return this.samples.length - this.offset; }

  snapshot() {
    return { samples: this.samples.slice(this.offset), observed: this.observed };
  }

  restore({ samples, observed }: ReturnType<SwipeHistory["snapshot"]>): void {
    this.samples = samples.slice();
    this.offset = 0;
    this.dx = samples.reduce((sum, input) => sum + input.dx, 0);
    this.observed = observed;
  }

  origin(timeUs: number, x: number): number {
    this.trim(timeUs);
    return x - this.dx;
  }

  clear(): void {
    this.samples.length = 0;
    this.offset = 0;
    this.dx = 0;
    this.observed = undefined;
  }

  push(input: Motion): void {
    if (input.dx) {
      if (Math.sign(input.dx) !== Math.sign(this.dx)) this.clear();
      this.samples.push(input);
      this.dx += input.dx;
    }
    this.observed = input;
    this.trim(input.timeUs);
  }

  private trim(timeUs: number): void {
    while (this.offset < this.samples.length) {
      const sample = this.samples[this.offset];
      const current = this.observed;
      // A smoothed audio-clock mapping can move slightly between two DOM
      // batches. Prefer actual elapsed device time. For probes between
      // samples, convert only the remaining part of the window to chart time.
      if (current?.deviceUs !== undefined && sample.deviceUs !== undefined && current.deviceUs >= sample.deviceUs) {
        const remaining = FLICK_WINDOWS_US.movementHistory - (current.deviceUs - sample.deviceUs);
        if (remaining >= 0 && timeUs - current.timeUs <= Math.round(remaining * this.rate)) break;
      } else if (timeUs - sample.timeUs <= this.windowUs) break;
      this.dx -= this.samples[this.offset++].dx;
    }
    if (this.offset === this.samples.length) this.clear();
    else if (this.offset >= 256 && this.offset * 2 >= this.samples.length) {
      this.samples = this.samples.slice(this.offset);
      this.offset = 0;
    }
  }

  match(target: Flick, timeUs: number, x: number): Sweep {
    const from = this.origin(timeUs, x);
    if (Math.abs(this.dx) <= FLICK_MIN_PPM) return "no-motion";
    if (!intersectsSweep(target.left, target.right, from, x)) return "outside";
    return (this.dx > 0) === (target.note.direction === "right") ? "hit" : "direction";
  }
}
