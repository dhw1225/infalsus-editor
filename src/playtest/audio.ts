import { HIT_SOUND_ASSET_FILES, HIT_SOUND_GAIN_BY_KIND, loadHitSoundBuffer } from "../audio/hitSoundAssets";
import type { HitSoundBufferLoader } from "../audio/HitSoundScheduler";
import type { HitSoundKind } from "../core/hitSounds";
import { automatic, type Judgement, type PlayChart, type PlaySession, type Target } from "../core/playtest";
import { TimingMap } from "../core/timing";
import type { ChartClock } from "./clock";
import type { PlaytestPreferences } from "./preferences";

export interface PlayResources {
  context: AudioContext;
  music?: AudioBuffer;
}

function hitKind(target: Target): HitSoundKind {
  if (target.part !== "head" || target.family === "sky") return "tick";
  if (target.family === "flick") return "flick";
  return target.note.laneStart === 0 || target.note.laneStart === 5 ? "side" : "floor";
}

/** The editor transport remains paused. This graph owns only its temporary voices. */
export class PlayAudio {
  private readonly buffers = new Map<HitSoundKind, AudioBuffer>();
  private readonly voices = new Map<AudioBufferSourceNode, GainNode>();
  private readonly loops = new Map<HitSoundKind, AudioBufferSourceNode>();
  private readonly played = new Set<number>();
  private readonly activeHolds = new Set<string>();
  private loading?: Promise<void>;
  private step = 0;
  private beatHorizon = 0;
  private gain = 0;
  private timing?: TimingMap;
  private limiter?: DynamicsCompressorNode;
  private clock?: ChartClock;
  missing: HitSoundKind[] = [];

  constructor(readonly resources: PlayResources, private readonly load: HitSoundBufferLoader = loadHitSoundBuffer) {}

  get voiceCount() { return this.voices.size; }

  preload(): Promise<void> {
    if (!this.loading) {
      const kinds = Object.keys(HIT_SOUND_ASSET_FILES) as HitSoundKind[];
      this.loading = Promise.all(kinds.map(async (kind) => {
        try {
          this.buffers.set(kind, await this.load(this.resources.context, kind));
        } catch {
          this.missing.push(kind);
        }
      })).then(() => undefined);
    }
    return this.loading;
  }

  async prepare(): Promise<void> {
    await Promise.all([this.resources.context.resume(), this.preload()]);
  }

  private voice(buffer: AudioBuffer, volume: number, rate = 1, loop = false, feedback = true) {
    const { context } = this.resources;
    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = buffer;
    source.playbackRate.value = rate;
    source.loop = loop;
    gain.gain.value = volume;
    source.connect(gain);
    if (feedback) {
      if (!this.limiter) {
        const limiter = context.createDynamicsCompressor();
        limiter.threshold.value = -9;
        limiter.ratio.value = 10;
        limiter.attack.value = 0.002;
        limiter.release.value = 0.08;
        limiter.connect(context.destination);
        this.limiter = limiter;
      }
      gain.connect(this.limiter);
    } else gain.connect(context.destination);
    this.voices.set(source, gain);
    source.onended = () => this.remove(source, false);
    return source;
  }

  private remove(source: AudioBufferSourceNode, stop: boolean): void {
    const gain = this.voices.get(source);
    if (!gain) return;
    this.voices.delete(source);
    source.onended = null;
    if (stop) {
      try { source.stop(); } catch { /* The output device can have closed. */ }
    }
    source.disconnect();
    gain.disconnect();
  }

  stop(): void {
    for (const source of this.voices.keys()) this.remove(source, true);
    this.loops.clear();
    this.limiter?.disconnect();
    this.limiter = undefined;
    this.clock = undefined;
    this.timing = undefined;
  }

  start(clock: ChartClock, chart: PlayChart, prefs: PlaytestPreferences, resume = false): void {
    this.stop();
    if (!resume) {
      this.played.clear();
      this.activeHolds.clear();
    }
    this.clock = clock;
    this.gain = prefs.feedbackVolume;
    const { music } = this.resources;
    const cue = music && clock.music(music.duration, chart.range.endUs);
    if (music && cue && prefs.musicVolume) {
      const source = this.voice(music, prefs.musicVolume, chart.rate, false, false);
      source.start(cue.when, cue.offset);
      source.stop(cue.stop);
    }
    this.timing = prefs.metronome ? new TimingMap(chart.source) : undefined;
    this.beatHorizon = clock.anchorUs - 1;
    // Never schedule manual hits from the preview chart.
    let lo = 0;
    let hi = chart.steps.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (chart.steps[mid].at < clock.anchorUs) lo = mid + 1;
      else hi = mid;
    }
    this.step = lo;
    this.schedule(chart);
  }

  private sound(kind: HitSoundKind, when = 0, loop = false, click = false) {
    const buffer = this.buffers.get(kind);
    if (!buffer || !this.gain || this.voices.size >= 96) return;
    const source = this.voice(buffer, this.gain * HIT_SOUND_GAIN_BY_KIND[kind] * (click ? 0.65 : 1),
      click ? 1.35 : 1, loop);
    source.start(when);
    return source;
  }

  /** Look ahead only for labelled assists and the optional metronome. */
  schedule(chart: PlayChart): void {
    const clock = this.clock;
    if (!clock || !this.gain) return;
    const now = this.resources.context.currentTime;
    const horizon = clock.chartAt(now + 0.12);
    if (chart.mode !== "manual") {
      while (this.step < chart.steps.length && chart.steps[this.step].at <= horizon) {
        const step = chart.steps[this.step++];
        if (step.kind !== "assist" || this.played.has(step.target.index)) continue;
        const when = clock.contextAt(step.at);
        if (when >= now - 0.05) this.sound(hitKind(step.target), Math.max(now, when));
      }
    }
    if (this.timing && this.beatHorizon < chart.range.endUs && horizon > this.beatHorizon) {
      const until = Math.min(horizon, chart.range.endUs - 1);
      const start = Math.max(this.beatHorizon + 1, clock.chartAt(now));
      if (start <= until && this.timing.beatAt(until) - this.timing.beatAt(start) < 64) {
        for (const beat of this.timing.gridLines(start, until, 1)) {
          if (beat.timeUs >= start) this.sound("tick", clock.contextAt(beat.timeUs), false, true);
        }
      }
      this.beatHorizon = until;
    }
  }

  hits(events: readonly Judgement[], horizonUs: number, rate: number): void {
    if (!this.clock) return;
    for (const { target, grade, auto, decidedUs } of events) {
      if (grade === "break" || this.played.has(target.index)) continue;
      this.played.add(target.index);
      if (target.family === "hold") this.activeHolds.add(target.noteId);
      // A rollback may correct old statistics, but must not replay old sounds.
      if (!auto && horizonUs - decidedUs <= 100_000 * rate) this.sound(hitKind(target));
    }
  }

  private sustain(kind: "hold" | "sky-area", enabled: boolean): void {
    const loop = this.loops.get(kind);
    if (enabled && !loop) {
      const voice = this.sound(kind, 0, true);
      if (voice) this.loops.set(kind, voice);
      if (kind === "sky-area") this.sound("sky");
    } else if (!enabled && loop) {
      this.remove(loop, true);
      this.loops.delete(kind);
    }
  }

  syncSustains(session: PlaySession): void {
    if (!this.clock) return;
    const { mode, range } = session.chart;
    const { sky, x, ground } = session.state;
    let holding = false;
    for (const note of ground.active) {
      if (automatic(mode, "hold") || (ground.holding(note) &&
        (this.activeHolds.has(note.id) || note.timeUs < range.startUs))) {
        holding = true;
        break;
      }
    }
    let linked = false;
    for (const area of sky.values()) {
      if (automatic(mode, "sky") || area.at(session.timeUs, x).linked) {
        linked = true;
        break;
      }
    }
    this.sustain("hold", holding);
    this.sustain("sky-area", linked);
  }

  calibration(count: number, interval: number): number {
    this.stop();
    const buffer = this.buffers.get("tick");
    if (!buffer) throw new Error("校准所需的按键音未载入。");
    const first = this.resources.context.currentTime + 0.6;
    for (let i = 0; i < count; i++) this.voice(buffer, 0.65, 1, false, false).start(first + i * interval);
    return first;
  }
}
