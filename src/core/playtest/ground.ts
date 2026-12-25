import { GROUND_WINDOWS_US as G } from "../sampling";
import type { HoldNote } from "../types";
import type { PlayChart } from "./compile";
import { GROUND_BAD_US, timingGrade, type GroundNote, type Judgement, type KeyInput, type PrimeInput, type Target } from "./rules";

export type RecordHit = (target: Target, hit: Omit<Judgement, "decidedUs" | "score" | "combo" | "target" | "auto">) => void;
type GroundTarget = Extract<Target, { family: "hold" | "tap" }>;

export function covered(note: GroundNote, lane: number): boolean {
  return lane >= note.laneStart && lane < note.laneStart + note.laneSpan;
}

export class GroundState {
  private readonly cursor = new Uint32Array(6);
  private readonly keys = new Map<string, number>();
  private readonly released = new Float64Array(6).fill(-Infinity);
  // Keep the first full release until the next eligible nonterminal sample.
  // This lets the review show the actual gap even on very slow charts.
  private readonly interrupted = new Map<HoldNote, number>();
  /** Signed distance of the best known covered time, or -Infinity if absent. */
  private readonly open = new Map<GroundTarget, number>();
  readonly held = new Uint16Array(6);
  readonly active = new Set<HoldNote>();

  constructor(
    private readonly chart: PlayChart,
    private readonly done: Uint8Array,
    private readonly record: RecordHit,
  ) {}

  holding(note: GroundNote): boolean {
    for (let i = note.laneStart; i < note.laneStart + note.laneSpan; i++) {
      if (this.held[i]) return true;
    }
    return false;
  }

  /** Physical coverage and eligibility for a continuing Hold are separate.
   * A skipped or missed head stops gating the sustain once it has resolved. */
  sustaining(note: HoldNote): boolean {
    const head = this.chart.holdWindows.get(note)?.headIndex;
    return (head === undefined || !!this.done[head]) && this.holding(note);
  }

  snapshot() {
    return {
      cursor: this.cursor.slice(), held: this.held.slice(), released: this.released.slice(),
      keys: [...this.keys], interrupted: [...this.interrupted], open: [...this.open], active: [...this.active],
    };
  }

  restore(snapshot: ReturnType<GroundState["snapshot"]>): void {
    this.cursor.set(snapshot.cursor);
    this.held.set(snapshot.held);
    this.released.set(snapshot.released);
    this.keys.clear();
    this.interrupted.clear();
    this.open.clear();
    this.active.clear();
    for (const [code, lane] of snapshot.keys) this.keys.set(code, lane);
    for (const [note, at] of snapshot.interrupted) this.interrupted.set(note, at);
    for (const [tick, best] of snapshot.open) this.open.set(tick, best);
    for (const note of snapshot.active) this.active.add(note);
  }

  reset(): void {
    this.keys.clear();
    this.held.fill(0);
    this.released.fill(-Infinity);
  }

  prime(input: PrimeInput): void {
    this.reset();
    for (const { lane, code } of input.keys) {
      this.keys.set(code, lane);
      this.held[lane]++;
      this.sustain(lane, input.timeUs);
    }
  }

  key(event: KeyInput): void {
    const { timeUs, code } = event;
    if (event.kind === "up") {
      const lane = this.keys.get(code);
      if (lane === undefined) return;
      this.keys.delete(code);
      if (--this.held[lane] !== 0) return;
      this.released[lane] = timeUs;
      for (const hold of this.active) {
        if (!covered(hold, lane) || this.holding(hold)) continue;
        const { headIndex, lastInterruptibleIndex, lastOffsetUs } = this.chart.holdWindows.get(hold)!;
        if (headIndex !== undefined && !this.done[headIndex]) continue;
        if (lastInterruptibleIndex === undefined || this.done[lastInterruptibleIndex]) continue;
        // The observed threshold compares the offset of the final scoring
        // sample with the signed time remaining to the head, not time to tail.
        if (timeUs - hold.timeUs > 50_000 - lastOffsetUs && !this.interrupted.has(hold)) {
          this.interrupted.set(hold, timeUs);
        }
      }
      return;
    }
    if (this.keys.has(code)) return;
    const { lane } = event;
    this.keys.set(code, lane);
    this.held[lane]++;
    // Only a fresh physical down may consume one head. Holds are listeners,
    // not owners of the lane. A different covered key can play a new head.
    const list = this.chart.lanes[lane];
    while (this.cursor[lane] < list.length && this.done[list[this.cursor[lane]].index]) this.cursor[lane]++;
    const target = list[this.cursor[lane]];
    if (target && target.timeUs - timeUs <= GROUND_BAD_US) {
      const errorUs = timeUs - target.timeUs;
      const grade = timingGrade(errorUs, target.family);
      if (grade) {
        this.record(target, grade === "break"
          ? { grade, lane, code, reason: "premature", evidenceUs: timeUs }
          : { grade, lane, code, errorUs, evidenceUs: timeUs });
      }
    }
    this.sustain(lane, timeUs);
  }

  private sustain(lane: number, timeUs: number): void {
    for (const [tick, best] of this.open) {
      if (!covered(tick.note, lane)) continue;
      const error = timeUs - tick.timeUs;
      if (Math.abs(error) < Math.abs(best)) this.open.set(tick, error);
      this.probe(tick, timeUs);
    }
  }

  openTick(tick: GroundTarget, timeUs: number): void {
    const { note } = tick;
    let best = -Infinity;
    for (let lane = note.laneStart; lane < note.laneStart + note.laneSpan; lane++) {
      best = Math.max(best, this.held[lane] ? timeUs : this.released[lane]);
    }
    this.open.set(tick, best - tick.timeUs);
  }

  probe(tick: GroundTarget, now: number): void {
    const note = tick.note;
    if (note.type !== "hold") return;
    const error = this.open.get(tick);
    if (error === undefined) return;
    const elapsed = now - tick.timeUs;
    // A release too far before a sample is not a new attack. It never
    // consumes a Bad window and can still be replaced by a later re-grip.
    const grade = timingGrade(error, tick.family) ?? "break";
    if (grade !== "exactPlus" && elapsed <= G.exactPlus) return;
    if ((grade === "near" || grade === "break") && elapsed <= G.exact) return;
    if (grade === "break" && elapsed <= G.near) return;
    this.open.delete(tick);
    const interruptedUs = !tick.terminal ? this.interrupted.get(note) : undefined;
    this.interrupted.delete(note);
    if (grade === "break") this.record(tick, { grade, reason: "released" });
    else if (interruptedUs !== undefined && grade !== "near") {
      this.record(tick, { grade: "near", reason: "interrupted", interruptedUs });
    }
    else if (grade === "exactPlus") this.record(tick, { grade });
    else this.record(tick, { grade, evidenceUs: tick.timeUs + error });
  }
}
