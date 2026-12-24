import { GROUND_WINDOWS_US as G } from "../sampling";
import type { HoldNote } from "../types";
import type { PlayChart } from "./compile";
import { GROUND_BAD_US, timingGrade, type GroundNote, type Judgement, type KeyInput, type Target } from "./rules";

export type RecordHit = (target: Target, hit: Omit<Judgement, "decidedUs" | "score" | "combo" | "target" | "auto">) => void;
type GroundTarget = Extract<Target, { family: "hold" | "tap" }>;

export function covered(note: GroundNote, lane: number): boolean {
  return lane >= note.laneStart && lane < note.laneStart + note.laneSpan;
}

export class GroundState {
  private readonly cursor = new Uint32Array(6);
  private readonly keys = new Map<string, number>();
  private readonly released = new Float64Array(6).fill(-Infinity);
  private readonly interrupted = new Set<HoldNote>();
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

  reset(): void {
    this.keys.clear();
    this.held.fill(0);
    this.released.fill(-Infinity);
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
        if (covered(hold, lane) && !this.holding(hold) && timeUs - hold.timeUs + hold.durationUs > 50_000) {
          this.interrupted.add(hold);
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
      const grade = timingGrade(errorUs);
      if (grade) {
        this.record(target, grade === "break"
          ? { grade, lane, code, reason: "premature", evidenceUs: timeUs }
          : { grade, lane, code, errorUs, evidenceUs: timeUs });
      }
    }
    for (const [tick, best] of this.open) {
      if (!covered(tick.note, lane)) continue;
      this.open.set(tick, Math.min(best, Math.abs(timeUs - tick.timeUs)));
      this.probe(tick, timeUs);
    }
  }

  openTick(tick: GroundTarget, timeUs: number): void {
    const { note } = tick;
    let best = Infinity;
    for (let lane = note.laneStart; lane < note.laneStart + note.laneSpan; lane++) {
      best = Math.min(best, tick.timeUs - (this.held[lane] ? timeUs : this.released[lane]));
    }
    this.open.set(tick, Math.max(0, best));
  }

  probe(tick: GroundTarget, now: number): void {
    const note = tick.note;
    if (note.type !== "hold") return;
    const distance = this.open.get(tick);
    if (distance === undefined) return;
    const elapsed = now - tick.timeUs;
    const grade = timingGrade(distance) ?? "break";
    if (grade !== "exactPlus" && elapsed <= G.exactPlus) return;
    if ((grade === "near" || grade === "break") && elapsed <= G.exact) return;
    if (grade === "break" && elapsed <= G.near) return;
    this.open.delete(tick);
    const drop = !tick.terminal && this.interrupted.delete(note);
    if (grade === "break") this.record(tick, { grade, reason: "released" });
    else if (drop && grade !== "near") this.record(tick, { grade: "near", reason: "interrupted" });
    else this.record(tick, { grade });
    if (tick.terminal) this.interrupted.delete(note);
  }
}
