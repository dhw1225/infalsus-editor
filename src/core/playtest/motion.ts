import { FLICK_WINDOWS_US } from "../sampling";
import { FLICK_MIN_PPM, SKY_SCALE, intersectsSweep, type Motion, type PlayInput, type Target } from "./rules";

export type Flick = Extract<Target, { family: "flick" }>;
export type Sweep = "outside" | "no-motion" | "direction" | "hit";

function translated(sample: Motion, raw: number): Motion {
  if (!Number.isSafeInteger(raw)) throw new Error("鼠标位移超过可用范围。");
  const x = Math.min(SKY_SCALE, Math.max(0, raw));
  const result = { ...sample, x };
  if (raw === x) delete result.rawX;
  else result.rawX = raw;
  return result;
}

/** Repair a live sample spliced ahead of another packet. In absolute mode
 * positions are measured. In relative mode displacements are measured.
 * Replays already contain the repaired pairs. Keep old checkpoint and
 * recording references immutable, and never cross a pause boundary. */
export function rebaseMotion(log: PlayInput[], index: number, basis: "absolute" | "relative") {
  const inserted = log[index];
  if (inserted.kind !== "move") return;
  let first = true;
  for (let i = index + 1; i < log.length; i++) {
    const next = log[i];
    if (next.kind === "prime" || next.kind === "reset") break;
    if (next.kind !== "move") continue;
    const raw = next.rawX ?? next.x;
    if (first) {
      // Before insertion the next sample began at the true predecessor.
      const origin = raw - next.dx;
      if (basis === "absolute") {
        log[index] = { ...inserted, dx: inserted.x - origin };
        log[i] = { ...next, dx: next.x - inserted.x };
        return;
      }
      log[index] = translated(inserted, origin + inserted.dx);
      first = false;
    }
    log[i] = translated(next, raw + inserted.dx);
  }
}

interface Packet {
  motion: Motion;
  inputIndex: number;
  /** Signed cumulative displacement since the last reversal. */
  end: number;
}

/** A deque of monotone runs. All notes can inspect a sweep without consuming it. */
export class SwipeHistory {
  private samples: Packet[] = [];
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

  get latestUs() { return this.size ? this.samples.at(-1)?.motion.timeUs : undefined; }
  get size() { return this.samples.length - this.probeOffset; }

  snapshot() {
    return { samples: this.samples.slice(this.offset), observed: this.observed, probeUs: this.probeUs };
  }

  restore({ samples, observed, probeUs }: ReturnType<SwipeHistory["snapshot"]>): void {
    this.clear();
    this.samples = samples.slice();
    this.dx = samples.reduce((sum, packet) => sum + packet.motion.dx, 0);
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

  push(input: Motion, inputIndex = -1): void {
    if (input.dx) {
      if (Math.sign(input.dx) !== Math.sign(this.dx)) this.clear();
      const end = (this.samples.at(-1)?.end ?? 0) + input.dx;
      this.samples.push({ motion: input, inputIndex, end });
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
      const sample = this.samples[this.probeOffset].motion;
      const current = this.observed;
      // A smoothed audio-clock mapping can move slightly between two DOM
      // batches. Prefer actual elapsed device time. For probes between
      // samples, convert only the remaining part of the window to chart time.
      if (current?.deviceUs !== undefined && sample.deviceUs !== undefined && current.deviceUs >= sample.deviceUs) {
        const remaining = FLICK_WINDOWS_US.movementHistory - (current.deviceUs - sample.deviceUs);
        if (remaining >= 0 && timeUs - current.timeUs <= Math.round(remaining * this.rate)) break;
      } else if (timeUs - sample.timeUs <= this.windowUs) break;
      this.probeDx -= this.samples[this.probeOffset++].motion.dx;
    }
  }

  match(target: Flick, timeUs: number, x: number): Sweep {
    const result = this.probe(target, timeUs, x);
    return typeof result === "string" ? result : "hit";
  }

  probe(target: Flick, timeUs: number, x: number): Exclude<Sweep, "hit"> | Packet {
    const from = this.origin(timeUs, x);
    if (Math.abs(this.probeDx) <= FLICK_MIN_PPM) return "no-motion";
    if (!intersectsSweep(target.left, target.right, from, x)) return "outside";
    if ((this.probeDx > 0) !== (target.note.direction === "right")) return "direction";

    // The whole retained stroke sets eligibility. Attribute the physical
    // error to the last packet still touching this particular target. The
    // swept suffixes are nested, even for left strokes or raw overshoot.
    let low = this.probeOffset;
    let high = this.samples.length;
    const last = this.samples[high - 1];
    if (intersectsSweep(target.left, target.right, x - last.motion.dx, x)) return last;
    while (low + 1 < high) {
      const mid = (low + high) >>> 1;
      const packet = this.samples[mid];
      const start = x - (last.end - packet.end + packet.motion.dx);
      if (intersectsSweep(target.left, target.right, start, x)) low = mid;
      else high = mid;
    }
    return this.samples[low];
  }
}
