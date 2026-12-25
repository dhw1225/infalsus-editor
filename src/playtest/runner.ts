import {
  automatic, compilePlayChart, PlaySession, replay, type InputRecording, type PlayChart, type PlayInput, type PrimeInput,
} from "../core/playtest";
import { measurePerformance, recordPerformance } from "../performance/performanceProbe";
import { PlayAudio } from "./audio";
import { ChartClock, OutputClock } from "./clock";
import { PlayControls } from "./controls";
import type { PointerBounds } from "./pointer";
import { settingsFor, type PracticePlan, type PracticeSource } from "./practice";

export type RunPhase = "loading" | "countdown" | "playing" | "paused" | "resuming" | "practice" | "results";
export interface RoundSummary {
  round: number;
  points: number;
  accuracy: number;
  breaks: number;
  combo: number;
}

export interface RoundResult {
  plan: PracticePlan;
  session: PlaySession;
  recording: InputRecording;
  rounds: RoundSummary[];
  pointerSource: string;
  clockSource: string;
  maxPending: number;
  replaying: boolean;
}

interface Presentation {
  notify: () => void;
  paint: (runner: PlayRunner) => void;
  cursor?: (x: number) => void;
  bounds: () => PointerBounds;
  error: (message: string) => void;
}

export class PlayRunner {
  readonly chart: PlayChart;
  readonly startUs: number;
  readonly endUs: number;
  readonly output: OutputClock;
  readonly controls: PlayControls;
  readonly rounds: RoundSummary[] = [];
  session: PlaySession;
  result?: RoundResult;
  phase: RunPhase = "loading";
  displayUs = 0;
  positionUs = 0;
  remaining = 0;
  pauseReason = "";
  repeat: boolean;
  maxPending = 0;
  private clock?: ChartClock;
  private request = 0;
  private generation = 0;
  private disposed = false;
  private pausedUs?: number;
  private primed = false;
  private resumeInput?: PrimeInput;
  private pendingKeyMs?: number;
  private pendingPointerMs?: number;
  private latestPointerUs = -Infinity;
  private painted?: {
    session: PlaySession; display: number; time: number; inputs: number; remaining: number; revisions: number;
    warmX?: number; warmKeys?: number;
  };

  constructor(
    source: PracticeSource,
    readonly plan: PracticePlan,
    readonly audio: PlayAudio,
    host: HTMLElement,
    readonly view: Presentation,
    readonly recording?: InputRecording,
  ) {
    this.chart = measurePerformance("playtest-compile-ms", () => compilePlayChart(source.chart, {
      rate: plan.rate, mode: plan.prefs.mode, inputOffsetUs: plan.prefs.inputOffsetUs, range: plan.range,
      mirror: plan.prefs.mirror,
    }));
    this.audio.prepareChart(this.chart);
    this.session = this.fresh();
    const offset = Math.round(plan.prefs.audioOffsetUs * plan.rate);
    const complete = plan.whole && !!source.durationUs;
    const lead = Math.round(plan.prefs.prerollUs * plan.rate);
    // Even a zero pre-roll must not discard the opening or last audio sample
    // of a full run. Practice intervals deliberately cut at the selected times.
    this.startUs = Math.min(plan.range.startUs - lead, complete ? -offset : Infinity);
    // Leave a short delivery margin for the final input batch, even when a
    // Flick window extends beyond an interval or input correction is positive.
    const delivery = this.chart.mode === "auto" ? 0 :
      Math.round(plan.prefs.inputOffsetUs * plan.rate) + Math.round(32_000 * plan.rate);
    this.endUs = Math.max(plan.range.endUs + Math.round(180_000 * plan.rate),
      this.chart.finishUs + delivery,
      complete ? source.durationUs - offset : -Infinity);
    this.repeat = !recording && plan.repeat;
    this.output = new OutputClock(audio.resources.context);
    this.controls = new PlayControls(host, plan.prefs, !!recording, {
      timestamp: this.timestamp, push: this.push, cursor: view.cursor, pause: this.pause,
      retry: this.retry, change: view.notify, bounds: view.bounds, stopAfterRound: this.stopAfterRound,
    });
  }

  get replaying() { return !!this.recording; }
  get round() { return this.rounds.length + 1; }
  get automaticGround() { return automatic(this.chart.mode, "tap"); }
  get automaticSky() { return automatic(this.chart.mode, "sky"); }

  /** Decisions stop at the final window. Let their effects expire even
   * while waiting for a delayed music tail or for the last input batch. */
  get feedbackUs() {
    const { finishUs, mode, inputOffsetUs, rate } = this.chart;
    if (this.session.timeUs < finishUs) return this.session.timeUs;
    return Math.max(finishUs, this.positionUs - (mode === "auto" ? 0 : Math.round(inputOffsetUs * rate)));
  }

  private fresh(): PlaySession {
    return this.recording ? replay(this.chart, this.recording) : new PlaySession(this.chart);
  }

  private stateChange = () => {
    if (this.audio.resources.context.state !== "running" && this.clock) this.pause("音频设备已暂停");
  };

  private setPhase(phase: RunPhase) {
    if (this.phase === phase) return;
    this.phase = phase;
    this.view.notify();
  }

  private cancel() {
    ++this.generation;
    cancelAnimationFrame(this.request);
    this.audio.resources.context.removeEventListener("statechange", this.stateChange);
    this.audio.stop();
    this.clock = undefined;
    this.pendingKeyMs = this.pendingPointerMs = undefined;
    this.latestPointerUs = -Infinity;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.cancel();
    this.controls.detach();
  }

  private fail(error: unknown) {
    this.dispose();
    this.view.error(error instanceof Error ? error.message : String(error));
  }

  private timestamp = (stamp: number) => {
    if (!this.clock || this.disposed) return undefined;
    const seconds = this.output.eventTime(stamp);
    const timeUs = this.clock.judgeAt(seconds);
    // During the final delivery margin a packet from past the deadline
    // can arrive before the last valid one. Reject it before it changes
    // the relative origin, absolute delta or physical key state.
    if (timeUs > this.chart.finishUs) return undefined;
    if (this.pausedUs === undefined) return timeUs;
    if (seconds < this.clock.anchorContext) {
      // A final count-in batch can be dispatched just after the first draw.
      // Re-prime from the corrected physical controls without attacking a head.
      this.primed = false;
      return null;
    }
    this.prime();
    return Math.max(this.pausedUs + 1, timeUs);
  };

  private prime() {
    if (this.pausedUs === undefined || this.primed) return;
    this.primed = true;
    if (!this.replaying && this.chart.mode !== "auto") {
      const snapshot = this.controls.prime(this.pausedUs + 1);
      if (this.resumeInput) this.session.replacePrime(this.resumeInput, snapshot);
      else this.session.push(snapshot);
      this.resumeInput = snapshot;
    }
  }

  private push = (event: PlayInput, receivedAtMs: number) => {
    try {
      if (!this.clock || this.disposed || this.replaying) return;
      if (event.kind === "move") this.session.push(event, this.controls.locked ? "relative" : "absolute");
      else this.session.push(event);
      this.maxPending = Math.max(this.maxPending, this.session.pending);
      recordPerformance("playtest-pending-count", this.session.pending);
      // Keyboard feedback goes straight to Web Audio on dispatch. Pointer
      // sample batches remain ordered and are drained with the next horizon.
      if (event.kind === "move") {
        if (event.timeUs <= this.chart.finishUs) {
          this.pendingPointerMs ??= receivedAtMs;
          this.latestPointerUs = Math.max(this.latestPointerUs, event.timeUs);
        }
        return;
      }
      const events = this.evaluate(event.timeUs);
      if (event.kind === "down" && events.some((hit) => !hit.auto && hit.grade !== "break" &&
        hit.target.part === "head" && hit.code === event.code && hit.evidenceUs === event.timeUs)) {
        this.pendingKeyMs ??= receivedAtMs;
      }
      this.audio.syncSustains(this.session);
    } catch (error) {
      this.fail(error);
    }
  };

  private evaluate(until: number) {
    const session = this.session;
    const previous = session.revisions;
    const events = measurePerformance("playtest-update-ms", () =>
      session.advance(Math.max(until, session.timeUs)));
    if (session.revisions !== previous) recordPerformance("playtest-revisions-count", session.revisions - previous);
    if (events.length) this.audio.hits(events, session.timeUs, this.plan.rate);
    return events;
  }

  private draw() {
    const { session, remaining, displayUs: display, painted } = this;
    const { timeUs: time, revisions, state: { input: inputs } } = session;
    const warmX = this.phase === "resuming" ? this.controls.rawX : undefined;
    const warmKeys = this.phase === "resuming" ? this.controls.heldMask : undefined;
    // The audio clock can stay at the same quantum for multiple frames,
    // especially during the frozen lead-in to a resume.
    if (session === painted?.session && display === painted.display && time === painted.time &&
      remaining === painted.remaining && inputs === painted.inputs && revisions === painted.revisions &&
      painted.warmX === warmX && painted.warmKeys === warmKeys) return;
    this.painted = { session, display, time, inputs, remaining, revisions, warmX, warmKeys };
    this.view.paint(this);
    if (this.pendingKeyMs !== undefined) {
      recordPerformance("playtest-key-to-draw-ms", performance.now() - this.pendingKeyMs);
    }
    if (this.pendingPointerMs !== undefined && time >= this.latestPointerUs) {
      recordPerformance("playtest-pointer-to-draw-ms", performance.now() - this.pendingPointerMs);
      this.pendingPointerMs = undefined;
    }
    this.pendingKeyMs = undefined;
  }

  private begin(resume: boolean) {
    const { context } = this.audio.resources;
    const { plan } = this;
    const lead = resume ? Math.max(1, Math.min(3, plan.prefs.prerollUs / 1e6)) : 0;
    if (!resume) {
      this.positionUs = this.startUs;
      this.pausedUs = undefined;
      this.maxPending = 0;
    }
    this.primed = false;
    this.resumeInput = undefined;
    this.output.reset();
    this.clock = new ChartClock(context.currentTime + 0.025 + lead, this.positionUs, settingsFor(plan));
    this.audio.start(this.clock, this.chart, plan.prefs, resume, plan.whole);
    context.addEventListener("statechange", this.stateChange);
    this.setPhase(resume ? "resuming" : "countdown");
    this.frame();
  }

  async start(resume = false) {
    if (this.disposed) return;
    this.cancel();
    const current = this.generation;
    this.painted = undefined;
    this.setPhase("loading");
    try {
      this.controls.attach(resume ? this.session.state.x : undefined);
      await this.audio.prepare();
      if (this.disposed || current !== this.generation) return;
      if (this.audio.resources.context.state !== "running") {
        this.pause("音频设备已暂停");
        return;
      }
      this.begin(resume);
    } catch (error) {
      if (!this.disposed && current === this.generation) this.fail(error);
    }
  }

  retry = () => {
    if (this.disposed) return;
    this.session = this.fresh();
    this.repeat = !this.recording && this.plan.repeat;
    this.pausedUs = undefined;
    void this.start();
  };

  pause = (reason = "已暂停") => {
    if (this.disposed || this.phase === "paused" || this.phase === "results" || this.phase === "practice") return;
    try {
      if (this.clock && (this.phase !== "resuming" || this.primed || this.resumeInput)) {
        this.prime();
        const at = this.output.sync();
        this.positionUs = this.clock.chartAt(at);
        this.displayUs = this.clock.displayAt(at);
        this.evaluate(this.chart.mode === "auto" ? this.positionUs : Math.max(this.latestPointerUs, this.clock.judgeAt(at)));
        this.pausedUs = this.session.timeUs;
        if (!this.replaying && this.chart.mode !== "auto") {
          this.session.push({ kind: "reset", timeUs: this.pausedUs + 1 });
        }
      }
      this.cancel();
      this.controls.detach();
      this.pauseReason = reason;
      this.remaining = 0;
      this.setPhase("paused");
      if (this.pausedUs !== undefined) this.draw();
    } catch (error) {
      this.fail(error);
    }
  };

  resume = () => {
    if (this.phase === "paused") void this.start(this.pausedUs !== undefined);
  };

  stopAfterRound = () => {
    if (!this.repeat) return;
    this.repeat = false;
    this.view.notify();
  };

  lastResult() {
    if (!this.result) return;
    this.cancel();
    this.controls.detach();
    this.setPhase(this.plan.whole && !this.plan.repeat ? "results" : "practice");
  }

  private finishRound() {
    const { score } = this.session.state;
    this.rounds.push({
      round: this.round, points: score.resultPoints, accuracy: score.accuracy, breaks: score.counts.break, combo: score.maxCombo,
    });
    const settings = settingsFor(this.plan);
    settings.pointerMode = this.controls.recordedPointerMode;
    this.result = {
      session: this.session, plan: this.plan, rounds: this.rounds,
      recording: this.recording ?? this.session.recording(settings), pointerSource: this.controls.source,
      clockSource: this.output.source, maxPending: this.maxPending, replaying: this.replaying,
    };
    if (!this.repeat) {
      this.lastResult();
      return;
    }
    this.cancel();
    this.controls.reset();
    this.session = this.fresh();
    this.view.notify();
    this.begin(false);
  }

  private frame = () => {
    const clock = this.clock;
    if (this.disposed || !clock) return;
    try {
      const output = this.output.sync();
      this.audio.schedule(this.chart);
      const warm = this.phase === "resuming" && output < clock.anchorContext;
      if (warm) this.remaining = Math.min(Math.max(1, Math.ceil(this.plan.prefs.prerollUs / 1_000_000)), 3,
        Math.ceil(clock.anchorContext - output));
      else {
        this.prime();
        const { rate, range } = this.chart;
        this.positionUs = clock.chartAt(output);
        this.displayUs = clock.displayAt(output);
        this.remaining = Math.min(Math.ceil((range.startUs - this.startUs) / (rate * 1_000_000)),
          Math.max(0, Math.ceil((range.startUs - this.positionUs) / (rate * 1_000_000))));
        this.setPhase(this.remaining > 0 ? "countdown" : "playing");
        // Match the Field contact to the same output instant as the body.
        // Even 4 ms of buffering displaces a 12 ms traverse by a third.
        // Delayed packets use normal rollback and the final delivery margin.
        const judgeUs = this.chart.mode === "auto" ? this.positionUs :
          Math.max(this.latestPointerUs, clock.judgeAt(output));
        this.evaluate(judgeUs);
        this.audio.syncSustains(this.session);
        if (this.session.timeUs >= this.chart.finishUs && this.positionUs >= this.endUs) {
          this.finishRound();
          return;
        }
      }
      this.draw();
      if (this.clock === clock) this.request = requestAnimationFrame(this.frame);
    } catch (error) {
      this.fail(error);
    }
  };
}
