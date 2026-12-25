import { FLICK_WINDOWS_US as F, SKY_WINDOWS_US } from "../sampling";
import { beforeInputs, type PlayChart, type Step } from "./compile";
import { GroundState, type RecordHit } from "./ground";
import { MOTION_SUBUNITS, mergeLateMotion, SwipeHistory, type Flick, type LateMotion, type Sweep } from "./motion";
import {
  DEMO_RULES, SKY_SCALE, Score, automatic, timingGrade,
  type Grade, type InputRecording, type Judgement, type PlayInput, type PrimeInput, type ReplaySettings, type SkySpan, type Target,
} from "./rules";
import { SkyTrack, type SkyStatus } from "./sky";

interface FlickCandidate {
  grade?: Grade;
  evidenceUs?: number;
  physicalUs?: number;
  inputIndex?: number;
  sweepEndX?: number;
  reason: Exclude<Sweep, "hit">;
}

type FieldTarget = Extract<Target, { family: "sky" }>;

// The Demo compares judgement classes, not the absolute time error. Perfect
// Late can replace Perfect Early. The two NEAR directions have equal priority.
function swipePriority(grade: Grade | undefined, elapsed: number): number {
  if (grade === "exactPlus") return 4;
  if (grade === "exact") return elapsed > 0 ? 3 : 2;
  return grade === "near" ? 1 : 0;
}

// A checkpoint contains only live state. Completed targets, hidden heads and
// trace seeds are rolled back by truncating the suffix of the decisions/steps.
// Never clone the input recording, chart or full done[] on the hot path.
interface Checkpoint {
  step: number;
  input: number;
  at: number;
  x: number;
  rawX: number;
  eventCount: number;
  score: ReturnType<Score["snapshot"]>;
  ground: ReturnType<GroundState["snapshot"]>;
  motion: ReturnType<SwipeHistory["snapshot"]>;
  sky: [SkySpan, SkyStatus][];
  waiting: [SkySpan, FieldTarget[]][];
  bridges: [SkySpan, SkyStatus][];
  lastSky?: SkyTrack;
  flicks: [Flick, FlickCandidate][];
}

const CHECKPOINT_COUNT = 21;
const CHECKPOINT_INTERVAL_US = 50_000;

/** When unrelated fields end together, the next serial group observes the
 * longest remaining lockout. No row order is used to select a link. */
function latestEnd(last: SkyTrack | undefined, track: SkyTrack): SkyTrack {
  if (!last || track.span.endUs > last.span.endUs) return track;
  if (track.span.endUs === last.span.endUs &&
    track.state.safety.remainingForcedMissUs > last.state.safety.remainingForcedMissUs) return track;
  return last;
}

class Evaluation {
  step = 0;
  input = 0;
  at = -Infinity;
  x = SKY_SCALE / 2;
  rawX = SKY_SCALE / 2;
  readonly events: Judgement[] = [];
  readonly hiddenHeads = new Set<string>();
  readonly score: Score;
  readonly ground: GroundState;
  readonly sky = new Map<SkySpan, SkyTrack>();
  readonly skySeeds = new Map<SkySpan, { status: SkyStatus; x: number; linkedBy?: number }>();
  readonly motion: SwipeHistory;
  private readonly bridges = new Map<SkySpan, SkyStatus>();
  /** Active contact is suspended during the short, connected gap. A visual
   * continuation may inspect the old endpoint without adding any samples. */
  get bridgedFields(): ReadonlyMap<SkySpan, SkyStatus> { return this.bridges; }
  private readonly waiting = new Map<SkySpan, FieldTarget[]>();
  private readonly done: Uint8Array;
  private readonly flicks = new Map<Flick, FlickCandidate>();
  private lastSky?: SkyTrack;
  private readonly checkpoints: Checkpoint[] = [];
  private readonly intervalUs: number;
  private saveAt = -Infinity;

  constructor(readonly chart: PlayChart) {
    this.done = new Uint8Array(chart.targets.length);
    this.score = new Score(chart.targets.length, chart.rules, chart.targetCounts);
    this.ground = new GroundState(chart, this.done, this.record);
    this.motion = new SwipeHistory(chart.rate);
    this.intervalUs = Math.max(1, Math.round(CHECKPOINT_INTERVAL_US * chart.rate));
  }

  needsRollback(timeUs: number): boolean {
    if (timeUs !== this.at) return timeUs < this.at;
    // A second key in the same timestamp can append in capture order unless
    // a post-input sample, probe, or tail has already observed that instant.
    const last = this.chart.steps[this.step - 1];
    if (last?.at === timeUs && !beforeInputs(last)) return true;
    // A moving edge can resolve a delayed Field even with no compiled step.
    const event = this.events.at(-1);
    return event?.decidedUs === timeUs && event.target.family === "sky";
  }

  private checkpoint(): void {
    if (this.checkpoints.length === CHECKPOINT_COUNT) this.checkpoints.shift();
    this.checkpoints.push({
      step: this.step, input: this.input, at: this.at, x: this.x, rawX: this.rawX,
      eventCount: this.events.length, score: this.score.snapshot(),
      ground: this.ground.snapshot(), motion: this.motion.snapshot(),
      sky: Array.from(this.sky, ([span, track]) => [span, { ...track.state }]),
      waiting: Array.from(this.waiting, ([span, queue]) => [span, queue.slice()]),
      bridges: [...this.bridges],
      // A removed track can no longer be mutated by the simulation.
      lastSky: this.lastSky,
      flicks: Array.from(this.flicks, ([target, candidate]) => [target, { ...candidate }]),
    });
    this.saveAt = this.at + this.intervalUs;
  }

  checkpointBefore(changedUs: number, until: number): Checkpoint | undefined {
    while (this.checkpoints.length) {
      const checkpoint = this.checkpoints.at(-1)!;
      if (checkpoint.at < changedUs && checkpoint.at <= until) return checkpoint;
      this.checkpoints.pop();
    }
    return undefined;
  }

  restore(snapshot: Checkpoint): void {
    for (let i = snapshot.eventCount; i < this.events.length; i++) {
      const { target } = this.events[i];
      this.done[target.index] = 0;
      if (target.part === "head") this.hiddenHeads.delete(target.noteId);
    }
    for (let i = snapshot.step; i < this.step; i++) {
      const step = this.chart.steps[i];
      if (step.kind === "skyStart") this.skySeeds.delete(step.span);
    }
    this.events.length = snapshot.eventCount;
    this.step = snapshot.step;
    this.input = snapshot.input;
    this.at = snapshot.at;
    this.x = snapshot.x;
    this.rawX = snapshot.rawX;
    this.score.restore(snapshot.score);
    this.ground.restore(snapshot.ground);
    this.motion.restore(snapshot.motion);
    this.sky.clear();
    for (const [span, status] of snapshot.sky) {
      const track = new SkyTrack(span, this.x);
      Object.assign(track.state, status);
      this.sky.set(span, track);
    }
    this.lastSky = snapshot.lastSky;
    this.waiting.clear();
    for (const [span, queue] of snapshot.waiting) this.waiting.set(span, queue.slice());
    this.bridges.clear();
    for (const [span, status] of snapshot.bridges) this.bridges.set(span, status);
    this.flicks.clear();
    for (const [target, candidate] of snapshot.flicks) this.flicks.set(target, { ...candidate });
    this.saveAt = this.at + this.intervalUs;
  }

  private record: RecordHit = (target, hit) => {
    if (this.done[target.index]) return;
    this.done[target.index] = 1;
    if (target.part === "head") this.hiddenHeads.add(target.noteId);
    if (target.family === "flick") this.flicks.delete(target);
    this.score.add(hit.grade, target.family);
    this.events.push({
      target, decidedUs: this.at, auto: automatic(this.chart.mode, target.family),
      combo: this.score.combo, score: this.score.points, ...hit,
    });
  };

  private evaluateFlick(target: Flick): void {
    const candidate = this.flicks.get(target);
    if (!candidate) return;
    const elapsed = this.at - target.timeUs;
    const result = this.motion.probe(target, this.at, this.x);
    if (typeof result !== "string" && Math.abs(elapsed) <= F.near) {
      const grade = timingGrade(elapsed, "flick");
      const priority = swipePriority(grade, elapsed);
      const current = swipePriority(candidate.grade, (candidate.evidenceUs ?? 0) - target.timeUs);
      if (priority > current || (elapsed <= 0 && priority === current)) {
        candidate.grade = grade;
        candidate.evidenceUs = this.at;
        candidate.physicalUs = result.motion.timeUs;
        candidate.inputIndex = result.inputIndex;
        candidate.sweepEndX = this.motion.packetEnd(result, this.x);
      }
    } else if (result === "direction" || (result === "outside" && candidate.reason === "no-motion")) {
      candidate.reason = result;
    }
    const { grade, physicalUs, evidenceUs } = candidate;
    if (grade && physicalUs !== undefined && evidenceUs !== undefined) {
      // A swipe on the early side stays provisional through the target instant.
      if (elapsed > 0 && (grade === "exactPlus" || evidenceUs > target.timeUs || elapsed > F.exact)) {
        this.record(target, { grade, evidenceUs, errorUs: physicalUs - target.timeUs,
          inputIndex: candidate.inputIndex, sweepEndX: candidate.sweepEndX });
      }
    } else if (elapsed > F.near) {
      this.record(target, { grade: "break", reason: candidate.reason });
    }
  }

  private fieldClose(target: FieldTarget): number {
    // A real segment end is inclusive. A practice cut is exclusive.
    return Math.min(target.span.endUs, this.chart.range.endUs - 1, target.timeUs + SKY_WINDOWS_US.near + 1);
  }

  private sampleField(target: FieldTarget): void {
    const { linked, safety } = this.sky.get(target.span)!.state;
    if (safety.broken) this.record(target, { grade: "break", reason: "penalty" });
    else if (linked) this.record(target, { grade: "exactPlus" });
    else if (this.chart.rules === DEMO_RULES || this.at >= this.fieldClose(target)) {
      this.record(target, { grade: "break", reason: "unlinked" });
    } else {
      // Retail wiki specifies the SKY timing domain for Field but does not
      // define how to timestamp a missing link. Studio accepts the first
      // effective contact before lockout or the end of this same segment.
      const waiting = this.waiting.get(target.span);
      if (waiting) waiting.push(target);
      else this.waiting.set(target.span, [target]);
    }
  }

  private resolveFields(): void {
    for (const [span, queue] of this.waiting) {
      const { linked, safety } = this.sky.get(span)!.state;
      let count = 0;
      for (const target of queue) {
        if (!linked && !safety.broken && this.at < this.fieldClose(target)) break;
        const grade = linked && !safety.broken && timingGrade(this.at - target.timeUs, "sky");
        // Geometry can move over a stationary cursor. Keep the timestamp of
        // eligibility separate from physical input errors in the analysis.
        if (grade) this.record(target, { grade, evidenceUs: this.at });
        else this.record(target, { grade: "break", reason: "unlinked" });
        count++;
      }
      if (count === queue.length) this.waiting.delete(span);
      else if (count) queue.splice(0, count);
    }
  }

  private positionSky(x: number, prime: boolean): void {
    // The map is in start order. At a seam the old segment can first
    // acquire contact from this very packet, after the successor opened.
    // Propagate only forward, only at that opening, never across branches.
    for (const [span, track] of this.sky) {
      if (prime) track.position(x);
      else track.move(x, this.x);
      if (this.at === span.startUs && span.previous && !track.state.linked && !track.state.safety.broken &&
        this.sky.get(span.previous)?.state.linked) {
        track.state.linked = true;
        this.skySeeds.get(span)!.linkedBy = this.input;
      }
    }
  }

  private apply(input: PlayInput): void {
    if (input.kind === "reset") {
      this.motion.clear();
      this.ground.reset();
    } else if (input.kind === "prime") {
      this.motion.clear();
      if (!automatic(this.chart.mode, "tap")) this.ground.prime(input);
      if (!automatic(this.chart.mode, "sky")) {
        this.rawX = this.x = input.x;
        this.positionSky(input.x, true);
      }
    } else if (input.kind === "move") {
      if (automatic(this.chart.mode, "sky")) return;
      this.motion.push(input, this.input);
      this.positionSky(input.x, false);
      this.x = input.x;
      this.rawX = input.rawX ?? input.x;
      for (const flick of this.flicks.keys()) this.evaluateFlick(flick);
    } else if (!automatic(this.chart.mode, "tap")) {
      this.ground.key(input);
    }
  }

  /** Take one snapshot before opening any of the fields at this instant.
   * An active track, a reserved short gap or a direct continuation means
   * that unrelated new tracks are parallel and start independently. */
  private serialCarry(startUs: number): SkyStatus | undefined {
    if (this.bridges.size || automatic(this.chart.mode, "sky")) return;
    let last = this.lastSky;
    for (const track of this.sky.values()) {
      if (track.span.endUs > startUs || track.span.bridgeGapUs) return;
      // Tails are removed after new starts at this same timestamp.
      last = latestEnd(last, track);
    }
    if (!last?.state.safety.broken) return;
    for (let i = this.step; i < this.chart.steps.length; i++) {
      const step = this.chart.steps[i];
      if (step.at !== this.at || !beforeInputs(step)) break;
      if (step.kind === "skyStart" && step.span.previous) return;
    }
    return last.state;
  }

  private run(step: Step, serialCarry?: SkyStatus): void {
    if ("target" in step && this.done[step.target.index]) return;
    switch (step.kind) {
      case "holdStart": this.ground.active.add(step.note); break;
      case "holdEnd": this.ground.active.delete(step.note); break;
      case "skyStart": {
        const { span } = step;
        const previous = span.previous && (this.sky.get(span.previous)?.state ?? this.bridges.get(span.previous));
        if (span.previous?.bridgeGapUs) this.bridges.delete(span.previous);
        const track = new SkyTrack(span, this.x, previous ?? serialCarry);
        if (!previous) track.move(this.x, this.motion.origin(this.at, this.x));
        this.skySeeds.set(span, { status: { ...track.state }, x: this.x });
        this.sky.set(span, track);
        break;
      }
      case "skyEnd": {
        const ended = this.sky.get(step.span)!;
        this.lastSky = latestEnd(this.lastSky, ended);
        if (step.span.bridgeGapUs) this.bridges.set(step.span, ended.state);
        this.sky.delete(step.span);
        break;
      }
      case "flickOpen":
        if (step.target.family === "flick") this.flicks.set(step.target, { reason: "no-motion" });
        break;
      case "holdOpen":
        if (step.target.family === "hold") this.ground.openTick(step.target, this.at);
        break;
      case "probe":
      case "expiry": {
        const { target } = step;
        if (target.family === "flick") this.evaluateFlick(target);
        else if (target.part === "head") this.record(target, { grade: "break", reason: "unplayed" });
        else if (target.family === "hold") this.ground.probe(target, this.at);
        break;
      }
      case "assist":
        this.record(step.target, { grade: "exactPlus" });
        break;
      case "sample": {
        const { target } = step;
        if (target.family === "sky") this.sampleField(target);
        break;
      }
    }
  }

  advance(until: number, inputs: readonly PlayInput[]): void {
    const { steps, mode } = this.chart;
    while (true) {
      let next = Math.min(steps[this.step]?.at ?? Infinity, inputs[this.input]?.timeUs ?? Infinity);
      if (this.waiting.size) {
        for (const [span, queue] of this.waiting) {
          next = this.sky.get(span)!.nextEntryCheck(Math.min(next, this.fieldClose(queue[0])), this.x);
        }
      }
      if (next > until) return;
      this.at = next;
      if (!automatic(mode, "sky")) for (const track of this.sky.values()) track.advance(next, this.x);
      // Expire closed windows, expose new ones, process ties in capture order,
      // grade samples with the new input state, and only then remove tails.
      let firstStart = true;
      let carry: SkyStatus | undefined;
      while (steps[this.step]?.at === next && beforeInputs(steps[this.step])) {
        const step = steps[this.step];
        if (firstStart && step.kind === "skyStart") {
          firstStart = false;
          carry = this.serialCarry(step.span.startUs);
        }
        this.step++;
        this.run(step, carry);
      }
      while (inputs[this.input]?.timeUs === next) {
        this.apply(inputs[this.input]);
        this.input++;
      }
      if (this.waiting.size) this.resolveFields();
      while (steps[this.step]?.at === next) this.run(steps[this.step++]);
      if (next >= this.saveAt && until - next <= CHECKPOINT_COUNT * this.intervalUs) this.checkpoint();
    }
  }
}

function validResidue(value?: number): boolean {
  return value === undefined || (Number.isInteger(value) &&
    value >= -MOTION_SUBUNITS / 2 && value < MOTION_SUBUNITS / 2);
}

function validate(input: PlayInput): void {
  if (!Number.isSafeInteger(input.timeUs)) throw new Error("输入时间必须为整数微秒。");
  if (input.kind === "move" || input.kind === "prime") {
    if (!Number.isSafeInteger(input.x) || input.x < 0 || input.x > SKY_SCALE ||
      (input.kind === "move" && (!Number.isSafeInteger(input.dx) ||
        !validResidue(input.startResidue) || !validResidue(input.endResidue) ||
        (input.deviceUs !== undefined && !Number.isSafeInteger(input.deviceUs)) ||
        (input.rawX !== undefined && !Number.isSafeInteger(input.rawX))))) {
      throw new Error("无效的鼠标采样。");
    }
    if (input.kind === "prime") {
      const codes = new Set<string>();
      for (const key of input.keys) {
        if (!Number.isInteger(key.lane) || key.lane < 0 || key.lane > 5 || !key.code || codes.has(key.code)) {
          throw new Error("无效的恢复键位。");
        }
        codes.add(key.code);
      }
    }
  } else if (input.kind !== "reset" && (!Number.isInteger(input.lane) || input.lane < 0 || input.lane > 5 || !input.code)) {
    throw new Error("无效的轨道输入。");
  }
}

export class PlaySession {
  private evaluation: Evaluation;
  private readonly log: PlayInput[] = [];
  private late?: LateMotion;
  private lastBoundary = -Infinity;
  private rewindUs = Infinity;
  private horizon = -Infinity;
  revisions = 0;

  constructor(readonly chart: PlayChart) {
    this.evaluation = new Evaluation(chart);
  }

  get state() { return this.evaluation; }
  get timeUs() { return this.horizon; }
  get inputs(): readonly PlayInput[] {
    this.flushMotion();
    return this.log;
  }
  get pending() { return this.log.length + (this.late?.samples.length ?? 0) - this.evaluation.input; }

  private after(timeUs: number) {
    let lo = 0;
    let hi = this.log.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.log[mid].timeUs <= timeUs) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  private flushMotion() {
    if (!this.late) return;
    mergeLateMotion(this.log, this.after(this.late.firstUs), this.late);
    this.late = undefined;
  }

  push(input: PlayInput, liveMotionBasis?: "absolute" | "relative"): void {
    validate(input);
    const { timeUs } = input;
    if (timeUs > this.chart.finishUs) return;
    if (this.evaluation.needsRollback(timeUs)) this.rewindUs = Math.min(this.rewindUs, timeUs);
    const late = this.log.length && this.log[this.log.length - 1].timeUs > timeUs;
    if (input.kind === "move" && liveMotionBasis && (this.late || late)) {
      // Fold additional packets into the pending suffix until the next
      // evaluation, key, control boundary or explicit read of the log.
      if (this.late && (this.late.basis !== liveMotionBasis || timeUs < this.lastBoundary)) this.flushMotion();
      const batch = this.late ??= { basis: liveMotionBasis, firstUs: timeUs, samples: [] };
      batch.firstUs = Math.min(batch.firstUs, timeUs);
      batch.samples.push(input);
      if (timeUs < this.lastBoundary) this.flushMotion();
      return;
    }
    this.flushMotion();
    if (input.kind === "reset" || input.kind === "prime") this.lastBoundary = Math.max(this.lastBoundary, timeUs);
    if (!this.log.length || this.log[this.log.length - 1].timeUs <= timeUs) this.log.push(input);
    else this.log.splice(this.after(timeUs), 0, input);
  }

  feed(inputs: readonly PlayInput[]): void {
    for (const input of inputs) this.push(input);
  }

  /** Correct a count-in sample delivered after the first live press. Replacing
   * the original entry preserves capture order relative to same-time attacks. */
  replacePrime(previous: PrimeInput, next: PrimeInput): void {
    if (previous.timeUs > this.chart.finishUs) return;
    this.flushMotion();
    const index = this.log.lastIndexOf(previous);
    if (index < 0) return;
    if (next.timeUs !== previous.timeUs) throw new Error("更正恢复状态时不能移动时间戳。");
    validate(next);
    this.log[index] = next;
    if (index < this.evaluation.input) this.rewindUs = Math.min(this.rewindUs, previous.timeUs);
  }

  /**
   * Returns new decisions and BREAKs corrected into hits, never duplicate
   * feedback for a previously played target. On revision, state.events holds
   * the complete corrected history, including combo, timing and score changes.
   */
  advance(timeUs: number): readonly Judgement[] {
    if (!Number.isSafeInteger(timeUs)) throw new Error("试玩时间必须为整数微秒。");
    this.flushMotion();
    let replaced: Map<number, Grade> | undefined;
    if (this.rewindUs < Infinity || timeUs < this.horizon) {
      const snapshot = this.evaluation.checkpointBefore(this.rewindUs, timeUs);
      replaced = new Map();
      for (let i = snapshot?.eventCount ?? 0; i < this.state.events.length; i++) {
        const { target, grade } = this.state.events[i];
        replaced.set(target.index, grade);
      }
      if (snapshot) this.evaluation.restore(snapshot);
      else this.evaluation = new Evaluation(this.chart);
      this.rewindUs = Infinity;
      this.revisions++;
    }
    const before = this.state.events.length;
    this.horizon = Math.min(timeUs, this.chart.finishUs);
    this.state.advance(this.horizon, this.log);
    if (this.horizon === this.chart.finishUs) this.state.score.finalize();
    const decisions = this.state.events.slice(before);
    return replaced ? decisions.filter(({ target, grade }) => {
      const previous = replaced.get(target.index);
      return !previous || (previous === "break" && grade !== "break");
    }) : decisions;
  }

  finish(): readonly Judgement[] {
    this.advance(this.chart.finishUs);
    return this.state.events.slice();
  }

  recording(settings: ReplaySettings): InputRecording {
    const { mode, rate, mirror, rules, inputOffsetUs } = this.chart;
    return {
      rules, chartId: this.chart.source.chartId, difficulty: this.chart.source.difficulty,
      range: { ...this.chart.range }, settings: { ...structuredClone(settings), mode, rate, mirror,
        inputOffsetUs: mode === "ground" || mode === "sky" ? inputOffsetUs : settings.inputOffsetUs },
      inputs: this.inputs.slice(),
    };
  }
}

export function replay(chart: PlayChart, recording: InputRecording): PlaySession {
  if (recording.rules !== chart.rules || recording.chartId !== chart.source.chartId ||
    (recording.settings.mirror ?? false) !== chart.mirror ||
    chart.source.difficulty !== recording.difficulty || chart.mode !== recording.settings.mode ||
    ((chart.mode === "ground" || chart.mode === "sky") && chart.inputOffsetUs !== recording.settings.inputOffsetUs) ||
    chart.rate !== recording.settings.rate || chart.range.startUs !== recording.range.startUs ||
    chart.range.endUs !== recording.range.endUs) throw new Error("回放与当前谱面、区间或规则不匹配。");
  const session = new PlaySession(chart);
  session.feed(recording.inputs);
  return session;
}
