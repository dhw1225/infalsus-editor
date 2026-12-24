import { FLICK_WINDOWS_US, GROUND_WINDOWS_US } from "../sampling";
import type { Difficulty, FlickNote, HoldNote, SkyAreaSegment, TapNote } from "../types";

export const PLAYTEST_RULES = "studio-demo-23040702.1";
export const GROUND_BAD_US = 150_000;
export const FLICK_MIN_PPM = 1_000;
export const SKY_SCALE = 1_000_000;
export const SKY_JOIN_US = 2_000;
export const MODES = ["manual", "ground", "sky", "auto"] as const;
export type PlayMode = typeof MODES[number];
export type Family = "tap" | "hold" | "flick" | "sky";
export type Grade = "exactPlus" | "exact" | "near" | "break";
export type Reason = "premature" | "unplayed" | "released" | "interrupted" | "no-motion" | "direction"
  | "outside" | "unlinked" | "penalty";
export type GroundNote = TapNote | HoldNote;

export interface PlayRange {
  /** Select target times in [startUs, endUs). An included head keeps its entire window. */
  startUs: number;
  endUs: number;
}
export interface RunOptions {
  mode: PlayMode;
  rate: number;
}
export function automatic(mode: PlayMode, family: Family): boolean {
  return mode === "auto" || mode === (family === "tap" || family === "hold" ? "sky" : "ground");
}
export function timingGrade(errorUs: number, flick = false): Grade | undefined {
  const w = flick ? FLICK_WINDOWS_US : GROUND_WINDOWS_US;
  const distance = Math.abs(errorUs);
  if (distance <= w.exactPlus) return "exactPlus";
  if (distance <= w.exact) return "exact";
  if (distance <= w.near) return "near";
  if (!flick && errorUs < 0 && errorUs >= -GROUND_BAD_US) return "break";
  return undefined;
}

export interface KeyInput {
  kind: "down" | "up";
  timeUs: number;
  code: string;
  lane: number;
}
export interface Motion {
  kind: "move";
  timeUs: number;
  /** Actual DOM sample time for interval diagnostics only. */
  deviceUs?: number;
  /** Numerator, denominator SKY_SCALE. Delta can include travel beyond the track. */
  x: number;
  dx: number;
}
export type PlayInput = KeyInput | Motion | { kind: "reset"; timeUs: number };
export interface ReplaySettings extends RunOptions {
  chartSpeed: number;
  inputOffsetUs: number;
  audioOffsetUs: number;
  visualOffsetUs: number;
  bindings: readonly (readonly string[])[];
  sensitivity: number;
  pointerMode: string;
}
export interface InputRecording {
  rules: string;
  chartId: string;
  difficulty: Difficulty;
  range: PlayRange;
  settings: ReplaySettings;
  inputs: readonly PlayInput[];
}
export interface SkySpan {
  noteId: string;
  segment: SkyAreaSegment;
  previous?: SkySpan;
  startUs: number;
  endUs: number;
}
interface TargetBase {
  index: number;
  timeUs: number;
  noteId: string;
  part: "head" | "tick" | "tail";
}
export type Target = TargetBase & (
  | { family: "tap" | "hold"; note: GroundNote; terminal?: boolean }
  | { family: "flick"; note: FlickNote; left: number; right: number }
  | { family: "sky"; span: SkySpan }
);
export interface Judgement {
  target: Target;
  grade: Grade;
  /** Chart time when the decision became final. */
  decidedUs: number;
  auto: boolean;
  /** Signed physical input time minus target. Absent for assistance, ticks and BREAK. */
  errorUs?: number;
  evidenceUs?: number;
  lane?: number;
  code?: string;
  reason?: Reason;
  combo: number;
  score: number;
}
export interface Counts {
  exactPlus: number;
  exact: number;
  near: number;
  break: number;
}
export function emptyCounts(): Counts {
  return { exactPlus: 0, exact: 0, near: 0, break: 0 };
}
export function rank(score: number): string {
  if (score >= 99_000_000) return "EX+";
  if (score >= 98_000_000) return "EX";
  if (score >= 95_000_000) return "AA";
  if (score >= 90_000_000) return "A";
  if (score >= 85_000_000) return "B";
  if (score >= 80_000_000) return "C";
  return "D";
}

export class Score {
  readonly counts = emptyCounts();
  combo = 0;
  maxCombo = 0;
  judged = 0;
  points = 0;
  pace = 13;

  constructor(readonly total: number) {}

  get accuracy(): number {
    return this.judged ? this.weight / this.judged : 0;
  }

  get weight(): number {
    return this.counts.exactPlus + this.counts.exact + this.counts.near / 2;
  }

  get completion(): string {
    if (!this.total || this.judged !== this.total) return "—";
    if (!this.counts.break) return this.counts.near ? "Full Link" : "Perfect Dive";
    return Math.trunc(Math.round(this.pace * 100) / 100) < 0 ? "Dive Failed" : "Dive Cleared";
  }

  add(grade: Grade): void {
    this.judged++;
    this.counts[grade]++;
    this.combo = grade === "break" ? 0 : this.combo + 1;
    this.maxCombo = Math.max(this.maxCombo, this.combo);
    // Round the whole numerator once. Never round the value of one note.
    this.points = Math.min(100_000_000 + this.total,
      Math.ceil(100_000_000 * this.weight / this.total) + this.counts.exactPlus);
    const step = grade === "break" ? -1 : (grade === "near" ? 25 : 50) / this.total;
    this.pace = Math.min(13, Math.max(-13, this.pace + step));
  }
}
