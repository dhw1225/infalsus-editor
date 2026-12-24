import { FLICK_WINDOWS_US as F } from "../sampling";
import { beforeInputs, type PlayChart, type Step } from "./compile";
import { GroundState, type RecordHit } from "./ground";
import { SwipeHistory, type Flick, type Sweep } from "./motion";
import {
  PLAYTEST_RULES, SKY_SCALE, Score, automatic, timingGrade,
  type Grade, type InputRecording, type Judgement, type PlayInput, type ReplaySettings, type SkySpan,
} from "./rules";
import { SkyTrack, type SkyStatus } from "./sky";

interface FlickCandidate {
  grade?: Grade;
  evidenceUs?: number;
  physicalUs?: number;
  reason: Exclude<Sweep, "hit">;
}

class Evaluation {
  step = 0;
  input = 0;
  at = -Infinity;
  x = SKY_SCALE / 2;
  readonly events: Judgement[] = [];
  readonly hiddenHeads = new Set<string>();
  readonly score: Score;
  readonly ground: GroundState;
  readonly sky = new Map<SkySpan, SkyTrack>();
  readonly skySeeds = new Map<SkySpan, { status: SkyStatus; x: number }>();
  readonly motion: SwipeHistory;
  private readonly done: Uint8Array;
  private readonly flicks = new Map<Flick, FlickCandidate>();
  private lastSky?: SkyTrack;

  constructor(readonly chart: PlayChart) {
    this.done = new Uint8Array(chart.targets.length);
    this.score = new Score(chart.targets.length);
    this.ground = new GroundState(chart, this.done, this.record);
    this.motion = new SwipeHistory(chart.rate);
  }

  private record: RecordHit = (target, hit) => {
    if (this.done[target.index]) return;
    this.done[target.index] = 1;
    if (target.part === "head") this.hiddenHeads.add(target.noteId);
    if (target.family === "flick") this.flicks.delete(target);
    this.score.add(hit.grade);
    this.events.push({
      target, decidedUs: this.at, auto: automatic(this.chart.mode, target.family),
      combo: this.score.combo, score: this.score.points, ...hit,
    });
  };

  private evaluateFlick(target: Flick): void {
    const candidate = this.flicks.get(target);
    if (!candidate) return;
    const elapsed = this.at - target.timeUs;
    const result = this.motion.match(target, this.at, this.x);
    if (result === "hit" && Math.abs(elapsed) <= F.near) {
      if (candidate.evidenceUs === undefined || Math.abs(elapsed) < Math.abs(candidate.evidenceUs - target.timeUs)) {
        candidate.grade = timingGrade(elapsed, true);
        candidate.evidenceUs = this.at;
        candidate.physicalUs = this.motion.latestUs;
      }
    } else if (result === "direction" || (result === "outside" && candidate.reason === "no-motion")) {
      candidate.reason = result;
    }
    const { grade, physicalUs, evidenceUs } = candidate;
    if (grade && physicalUs !== undefined) {
      // A swipe on the early side stays provisional through the target instant.
      if (elapsed > 0 && (grade === "exactPlus" || elapsed > (grade === "exact" ? F.exactPlus : F.exact))) {
        this.record(target, { grade, evidenceUs, errorUs: physicalUs - target.timeUs });
      }
    } else if (elapsed > F.near) {
      this.record(target, { grade: "break", reason: candidate.reason });
    }
  }

  private apply(input: PlayInput): void {
    if (input.kind === "reset") {
      this.motion.clear();
      this.ground.reset();
    } else if (input.kind === "move") {
      if (automatic(this.chart.mode, "sky")) return;
      this.motion.push(input);
      for (const track of this.sky.values()) track.move(input.x, this.x);
      this.x = input.x;
      for (const flick of this.flicks.keys()) this.evaluateFlick(flick);
    } else if (!automatic(this.chart.mode, "tap")) {
      this.ground.key(input);
    }
  }

  private run(step: Step): void {
    if ("target" in step && this.done[step.target.index]) return;
    switch (step.kind) {
      case "holdStart": this.ground.active.add(step.note); break;
      case "holdEnd": this.ground.active.delete(step.note); break;
      case "skyStart": {
        const { span } = step;
        const previous = span.previous && (this.sky.get(span.previous) ??
          (this.lastSky?.span === span.previous ? this.lastSky : undefined));
        const carry = previous ?? (this.sky.size === 0 && this.lastSky?.state.safety.broken ? this.lastSky : undefined);
        const track = new SkyTrack(span, this.x, carry?.state);
        if (!previous) track.move(this.x, this.motion.origin(this.at, this.x));
        this.skySeeds.set(span, { status: { ...track.state }, x: this.x });
        this.sky.set(span, track);
        break;
      }
      case "skyEnd":
        this.lastSky = this.sky.get(step.span);
        this.sky.delete(step.span);
        break;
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
        if (target.family !== "sky") break;
        const { linked, safety } = this.sky.get(target.span)!.state;
        if (safety.broken) this.record(target, { grade: "break", reason: "penalty" });
        else if (!linked) this.record(target, { grade: "break", reason: "unlinked" });
        else this.record(target, { grade: "exactPlus" });
        break;
      }
    }
  }

  advance(until: number, inputs: readonly PlayInput[]): void {
    const { steps, mode } = this.chart;
    while (true) {
      const next = Math.min(steps[this.step]?.at ?? Infinity, inputs[this.input]?.timeUs ?? Infinity);
      if (next > until) return;
      this.at = next;
      if (!automatic(mode, "sky")) for (const track of this.sky.values()) track.advance(next, this.x);
      // Expire closed windows, expose new ones, process ties in capture order,
      // grade samples with the new input state, and only then remove tails.
      while (steps[this.step]?.at === next && beforeInputs(steps[this.step])) this.run(steps[this.step++]);
      while (inputs[this.input]?.timeUs === next) this.apply(inputs[this.input++]);
      while (steps[this.step]?.at === next) this.run(steps[this.step++]);
    }
  }
}

function validate(input: PlayInput): void {
  if (!Number.isSafeInteger(input.timeUs)) throw new Error("输入时间必须为整数微秒。");
  if (input.kind === "move") {
    if (!Number.isSafeInteger(input.x) || input.x < 0 || input.x > SKY_SCALE || !Number.isSafeInteger(input.dx)) {
      throw new Error("无效的鼠标采样。");
    }
  } else if (input.kind !== "reset" && (!Number.isInteger(input.lane) || input.lane < 0 || input.lane > 5 || !input.code)) {
    throw new Error("无效的轨道输入。");
  }
}

export class PlaySession {
  private evaluation: Evaluation;
  private readonly log: PlayInput[] = [];
  private rewind = false;
  private horizon = -Infinity;
  revisions = 0;

  constructor(readonly chart: PlayChart) {
    this.evaluation = new Evaluation(chart);
  }

  get state() { return this.evaluation; }
  get timeUs() { return this.horizon; }
  get inputs(): readonly PlayInput[] { return this.log; }
  get pending() { return this.log.length - this.evaluation.input; }

  push(input: PlayInput): void {
    validate(input);
    if (input.timeUs > this.chart.finishUs) return;
    if (input.timeUs <= this.evaluation.at) this.rewind = true;
    if (!this.log.length || this.log[this.log.length - 1].timeUs <= input.timeUs) {
      this.log.push(input);
    } else {
      // Stable upper bound. A late DOM batch can predate an already judged
      // tick. Re-evaluate it against the original input log, never handler time.
      let lo = 0;
      let hi = this.log.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (this.log[mid].timeUs <= input.timeUs) lo = mid + 1;
        else hi = mid;
      }
      this.log.splice(lo, 0, input);
    }
  }

  feed(inputs: readonly PlayInput[]): void {
    for (const input of inputs) this.push(input);
  }

  /** The presentation horizon does not create judgement events. */
  advance(timeUs: number): readonly Judgement[] {
    if (!Number.isSafeInteger(timeUs)) throw new Error("试玩时间必须为整数微秒。");
    if (this.rewind || timeUs < this.horizon) {
      this.evaluation = new Evaluation(this.chart);
      this.rewind = false;
      this.revisions++;
    }
    const before = this.state.events.length;
    this.horizon = Math.min(timeUs, this.chart.finishUs);
    this.state.advance(this.horizon, this.log);
    return this.state.events.slice(before);
  }

  finish(): readonly Judgement[] {
    this.advance(this.chart.finishUs);
    return this.state.events;
  }

  recording(settings: ReplaySettings): InputRecording {
    return {
      rules: PLAYTEST_RULES, chartId: this.chart.source.chartId, difficulty: this.chart.source.difficulty,
      range: { ...this.chart.range }, settings: { ...structuredClone(settings), mode: this.chart.mode, rate: this.chart.rate },
      inputs: this.log.slice(),
    };
  }
}

export function replay(chart: PlayChart, recording: InputRecording): PlaySession {
  if (recording.rules !== PLAYTEST_RULES || recording.chartId !== chart.source.chartId ||
    chart.source.difficulty !== recording.difficulty || chart.mode !== recording.settings.mode ||
    chart.rate !== recording.settings.rate || chart.range.startUs !== recording.range.startUs ||
    chart.range.endUs !== recording.range.endUs) throw new Error("回放与当前谱面、区间或规则不匹配。");
  const session = new PlaySession(chart);
  session.feed(recording.inputs);
  return session;
}
