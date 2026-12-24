import { FLICK_WINDOWS_US } from "../sampling";
import { FLICK_MIN_PPM, type Motion, type Target } from "./rules";

export type Flick = Extract<Target, { family: "flick" }>;
export type Sweep = "outside" | "no-motion" | "direction" | "hit";

/** A deque of monotone runs. All notes can inspect a sweep without consuming it. */
export class SwipeHistory {
  private samples: Motion[] = [];
  private offset = 0;
  private dx = 0;
  private readonly windowUs: number;

  constructor(rate: number) {
    this.windowUs = Math.round(FLICK_WINDOWS_US.movementHistory * rate);
  }

  get latestUs() { return this.samples.at(-1)?.timeUs; }
  get size() { return this.samples.length - this.offset; }

  origin(timeUs: number, x: number): number {
    this.trim(timeUs);
    return x - this.dx;
  }

  clear(): void {
    this.samples.length = 0;
    this.offset = 0;
    this.dx = 0;
  }

  push(input: Motion): void {
    if (!input.dx) return;
    if (Math.sign(input.dx) !== Math.sign(this.dx)) this.clear();
    this.samples.push(input);
    this.dx += input.dx;
    this.trim(input.timeUs);
  }

  private trim(timeUs: number): void {
    const first = timeUs - this.windowUs;
    while (this.offset < this.samples.length && this.samples[this.offset].timeUs < first) {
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
    if (Math.min(from, x) > target.right + 1e-8 || Math.max(from, x) < target.left - 1e-8) return "outside";
    return (this.dx > 0) === (target.note.direction === "right") ? "hit" : "direction";
  }
}
