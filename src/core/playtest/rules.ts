import { GROUND_WINDOWS_US, SKY_WINDOWS_US } from "../sampling";
import type { Difficulty, FlickNote, HoldNote, SkyAreaSegment, TapNote } from "../types";

/** Community rules for the retail build documented by Chinese wiki revision
 * 2124. Keep the earlier Demo interpretation explicitly selectable for tests. */
export const PLAYTEST_RULES = "studio-wiki-26151514.2";
export const DEMO_RULES = "studio-demo-23040702.3";
export type RuleVersion = typeof PLAYTEST_RULES | typeof DEMO_RULES;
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
  /** The caller supplied a reflected practice copy, already normalized. */
  mirror?: boolean;
  /** Device-time correction already applied to manual event timestamps. */
  inputOffsetUs?: number;
}
export function automatic(mode: PlayMode, family: Family): boolean {
  return mode === "auto" || mode === (family === "tap" || family === "hold" ? "sky" : "ground");
}

/** Closed sweep in millionths of SKY width. Decimal rational conversions
 * can drift by a few ulps, well below one millionth of a sample unit. */
export function intersectsSweep(left: number, right: number, a: number, b: number): boolean {
  return Math.min(a, b) <= right + 1e-8 && Math.max(a, b) >= left - 1e-8;
}

export type TimingResult = "shiny" | "perfectEarly" | "perfectLate" | "nearEarly" | "nearLate" | "miss" | "bad" | "none";

/** Signed input time minus target time (opposite to the wiki's delta).
 * A timing result alone never authorizes a key, direction or field contact. */
export function classifyTiming(errorUs: number, family: Family): TimingResult {
  const sky = family === "flick" || family === "sky";
  const w = sky ? SKY_WINDOWS_US : GROUND_WINDOWS_US;
  const distance = Math.abs(errorUs);
  if (distance <= w.exactPlus) return "shiny";
  if (distance <= w.exact) return errorUs < 0 ? "perfectEarly" : "perfectLate";
  if (distance <= w.near) return errorUs < 0 ? "nearEarly" : "nearLate";
  if (errorUs > 0) return "miss";
  if (!sky && errorUs >= -GROUND_BAD_US) return "bad";
  return "none";
}

/** Only grades available to an input. Expiry of a Miss belongs to the
 * timeline, so a late stroke can still play a following open head. */
export function timingGrade(errorUs: number, family: Family | boolean = "tap"): Grade | undefined {
  switch (classifyTiming(errorUs, typeof family === "boolean" ? (family ? "flick" : "tap") : family)) {
    case "shiny": return "exactPlus";
    case "perfectEarly": case "perfectLate": return "exact";
    case "nearEarly": case "nearLate": return "near";
    case "bad": return "break";
    case "none": case "miss": return undefined;
  }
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
  /** Monotonic device time for movement history and interval diagnostics. */
  deviceUs?: number;
  /** Numerator, denominator SKY_SCALE. Delta can include travel beyond the track. */
  x: number;
  dx: number;
  /** Unclamped relative cursor, when outside the playable width. */
  rawX?: number;
  /** Rounding residues before and after a live relative movement. Signed
   * integer fractions of a SKY unit (denominator MOTION_SUBUNITS per ppm).
   * Omitted for zero. Scoring and replay use the corrected x and dx only. */
  startResidue?: number;
  endResidue?: number;
}

/** Re-establish controls held through a resume count-in without attacking a head or Flick. */
export interface PrimeInput {
  kind: "prime";
  timeUs: number;
  keys: readonly Pick<KeyInput, "code" | "lane">[];
  x: number;
}

export type PlayInput = KeyInput | Motion | PrimeInput | { kind: "reset"; timeUs: number };
export interface ReplaySettings extends RunOptions {
  chartSpeed: number;
  inputOffsetUs: number;
  audioOffsetUs: number;
  visualOffsetUs: number;
  bindings: readonly (readonly string[])[];
  sensitivity: number;
  pointerMode: string;
  /** Requested at capture time. Replay consumes the stored movements directly. */
  unadjustedMovement?: boolean;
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
  /** A connected successor starts after this segment has left the active set. */
  bridgeGapUs?: number;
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
  /** Time of the candidate used to grade a discrete hit or delayed contact.
   * Continuous evidence (e.g. release or boundary crossing) is not an error. */
  evidenceUs?: number;
  /** Index into this session's stable, time-ordered log. Identifies the
   * actual Flick packet even when several reversals share a timestamp. */
  inputIndex?: number;
  /** End of the effective packet in SKY_SCALE units at the selected
   * probe. Can differ from the visible position after edge clipping. */
  sweepEndX?: number;
  /** First full release that actually downgraded this Hold sample. */
  interruptedUs?: number;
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

export const PACE_LIMIT = 15;
const DEMO_PACE_LIMIT = 13;
export type FamilyCounts = Record<Family, number>;

export class Score {
  readonly counts = emptyCounts();
  /** Remaining scoring records, including sustain ticks, grouped by family. */
  readonly pending?: FamilyCounts;
  combo = 0;
  maxCombo = 0;
  judged = 0;
  points = 0;
  private readonly limit: number;
  private paceUnits: number;
  private finalized = false;

  constructor(
    readonly total: number,
    readonly rules: RuleVersion = PLAYTEST_RULES,
    expected?: Readonly<FamilyCounts>,
  ) {
    if (expected) this.pending = { ...expected };
    this.limit = (rules === DEMO_RULES ? DEMO_PACE_LIMIT : PACE_LIMIT) * (total || 1);
    this.paceUnits = this.limit;
  }

  get accuracy(): number {
    const denominator = this.finalized ? this.total : this.judged;
    return denominator ? this.weight / denominator : 0;
  }

  get weight(): number {
    return this.counts.exactPlus + this.counts.exact + this.counts.near / 2;
  }

  /** Retail scores round up once, as on the HUD. Only the Demo truncates. */
  get resultPoints(): number {
    if (this.rules !== DEMO_RULES) return this.points;
    return this.total ? Math.min(100_000_000 + this.total,
      Math.floor(100_000_000 * this.weight / this.total) + this.counts.exactPlus) : 0;
  }

  get pace(): number {
    return this.paceUnits / (this.total || 1);
  }

  /** The Demo rounds to hundredths then truncates toward zero. */
  get paceValue(): number {
    if (this.rules !== DEMO_RULES) return this.pace;
    return Math.sign(this.pace) * Math.trunc(Math.round(Math.abs(this.pace) * 100) / 100) || 0;
  }

  finalize(): void {
    this.finalized = true;
  }

  get completion(): string {
    if (!this.total) return "—";
    const pending = this.pending;
    if (this.judged !== this.total || (pending && (pending.tap || pending.hold || pending.flick || pending.sky))) {
      return this.finalized ? "Dive Failed" : "—";
    }
    if (this.paceValue < 0) return "Dive Failed";
    if (!this.counts.break) return this.counts.near ? "Full Link" : "Perfect Dive";
    return "Dive Cleared";
  }

  snapshot() {
    return { counts: { ...this.counts }, combo: this.combo, maxCombo: this.maxCombo,
      judged: this.judged, points: this.points, paceUnits: this.paceUnits, finalized: this.finalized,
      pending: this.pending && { ...this.pending } };
  }

  restore(snapshot: ReturnType<Score["snapshot"]>): void {
    Object.assign(this.counts, snapshot.counts);
    this.combo = snapshot.combo;
    this.maxCombo = snapshot.maxCombo;
    this.judged = snapshot.judged;
    this.points = snapshot.points;
    this.paceUnits = snapshot.paceUnits;
    this.finalized = snapshot.finalized;
    if (this.pending) Object.assign(this.pending, snapshot.pending);
  }

  add(grade: Grade, family?: Family): void {
    if (this.judged >= this.total) throw new Error("判定数超出本轮计分点数。");
    if (this.pending) {
      if (!family || this.pending[family] <= 0) throw new Error("判定与待处理音符类型不匹配。");
      this.pending[family]--;
    }
    this.judged++;
    this.counts[grade]++;
    this.combo = grade === "break" ? 0 : this.combo + 1;
    this.maxCombo = Math.max(this.maxCombo, this.combo);
    // Round the whole numerator once. Never round the value of one note.
    this.points = this.weight === this.total ? 100_000_000 + this.counts.exactPlus :
      Math.min(100_000_000 + this.total, Math.ceil(100_000_000 * this.weight / this.total) + this.counts.exactPlus);
    // Keep the gauge in units of 1/N. Repeated fractional recoveries must not
    // leave a mathematically zero gauge a few ulps below the failure line.
    const gain = this.rules === DEMO_RULES ? 50 : 100;
    const step = grade === "break" ? -this.total : grade === "near" ? gain / 2 : gain;
    this.paceUnits = Math.min(this.limit, Math.max(-this.limit, this.paceUnits + step));
  }
}
