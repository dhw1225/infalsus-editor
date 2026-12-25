import { FLICK_WINDOWS_US } from "../sampling";
import { FLICK_MIN_PPM, SKY_SCALE, intersectsSweep, type Motion, type PlayInput, type Target } from "./rules";

export type Flick = Extract<Target, { family: "flick" }>;
export type Sweep = "outside" | "no-motion" | "direction" | "hit";

// Split full units from the fractional remainder so long raw overshoots
// don't require multiplying a large coordinate by the denominator.
export const MOTION_SUBUNITS = 1_000_000_000;

function relativePacket(timeUs: number, deviceUs: number | undefined, origin: number,
  start: number, whole: number, fraction: number): Motion | undefined {
  const carry = Math.floor((start + fraction + MOTION_SUBUNITS / 2) / MOTION_SUBUNITS);
  const end = start + fraction - carry * MOTION_SUBUNITS;
  const dx = whole + carry;
  const raw = origin + dx;
  if (!Number.isSafeInteger(raw) || !Number.isSafeInteger(dx)) return undefined;
  const x = Math.min(SKY_SCALE, Math.max(0, raw));
  const motion: Motion = { kind: "move", timeUs, dx, x };
  if (deviceUs !== undefined) motion.deviceUs = deviceUs;
  if (raw !== x) motion.rawX = raw;
  if (start) motion.startResidue = start;
  if (end) motion.endResidue = end;
  return motion;
}

export function relativeMotion(timeUs: number, deviceUs: number, origin: number, start: number, delta: number) {
  const whole = Math.round(delta);
  return relativePacket(timeUs, deviceUs, origin, start, whole, Math.round((delta - whole) * MOTION_SUBUNITS));
}

function translated(sample: Motion, origin: number, start: number): Motion {
  // The measured displacement is dx plus the difference of the two
  // residues. Rounded dx alone can shift a reversal across the threshold.
  const fraction = (sample.endResidue ?? 0) - (sample.startResidue ?? 0);
  const result = relativePacket(sample.timeUs, sample.deviceUs, origin, start, sample.dx, fraction);
  if (!result) throw new Error("鼠标位移超过可用范围。");
  return result;
}

export interface LateMotion {
  basis: "absolute" | "relative";
  firstUs: number;
  samples: Motion[];
}

/** Rebuild the affected suffix once per delivery batch. The first old
 * motion still has the true predecessor before the splice. If only
 * keys followed the splice, the first delivered sample has that origin.
 * The caller keeps each batch within one uninterrupted control epoch. */
export function mergeLateMotion(log: PlayInput[], from: number, { basis, samples }: LateMotion) {
  const suffix = log.slice(from);
  const first = suffix.find(e => e.kind === "move" || e.kind === "prime" || e.kind === "reset");
  const anchor = first?.kind === "move" ? first : samples[0];
  let raw = (anchor.rawX ?? anchor.x) - anchor.dx;
  let residue = anchor.startResidue ?? 0;
  // Stable sort retains capture order for ties, including old samples
  // already observed at a timestamp in the middle of this batch.
  for (const sample of samples) suffix.push(sample);
  suffix.sort((a, b) => a.timeUs - b.timeUs);
  let repair = true;
  for (const event of suffix) {
    if (event.kind === "prime" || event.kind === "reset") repair = false;
    if (!repair || event.kind !== "move") {
      log[from++] = event;
      continue;
    }
    const next = basis === "relative" ? translated(event, raw, residue) :
      event.dx === event.x - raw ? event : { ...event, dx: event.x - raw };
    log[from++] = next;
    raw = next.rawX ?? next.x;
    residue = next.endResidue ?? 0;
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

  /** The retained path ends at the clamped cursor. When a relative mouse
   * has overshot an edge, a packet's part of this path can be displaced
   * from the cursor positions at which the packet was originally seen. */
  packetEnd(packet: Packet, x: number): number {
    return x - (this.samples[this.samples.length - 1].end - packet.end);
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
      const start = this.packetEnd(packet, x) - packet.motion.dx;
      if (intersectsSweep(target.left, target.right, start, x)) low = mid;
      else high = mid;
    }
    return this.samples[low];
  }
}
