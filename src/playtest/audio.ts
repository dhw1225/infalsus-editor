import { HIT_SOUND_ASSET_FILES, HIT_SOUND_GAIN_BY_KIND, loadHitSoundBuffer } from "../audio/hitSoundAssets";
import type { HitSoundBufferLoader } from "../audio/HitSoundScheduler";
import type { HitSoundKind } from "../core/hitSounds";
import { automatic, type Family, type Judgement, type PlayChart, type PlaySession, type Target } from "../core/playtest";
import { TimingMap } from "../core/timing";
import type { ChartClock } from "./clock";
import { hitSoundsMuted, type PlaytestPreferences } from "./preferences";

export interface PlayResources {
  context: AudioContext;
  music?: AudioBuffer;
}

// Keep quiet transients intact. A stateless transfer curve avoids the
// DynamicsCompressorNode's built-in look-ahead delay on interactive sounds.
const FEEDBACK_CURVE = Float32Array.from({ length: 2049 }, (_, i) => {
  const x = i / 1024 - 1;
  return Math.abs(x) <= 0.5 ? x : Math.sign(x) * (0.5 + 0.45 * Math.tanh((Math.abs(x) - 0.5) / 0.45));
});
type LoopKind = "hold" | "sky-area";
interface Span { startUs: number; endUs: number }

/** An automatic channel is scheduled on chart time, independent of human
 * input correction. Merge touching sustains before creating audio sources. */
function assistedLoops(chart: PlayChart): Record<LoopKind, Span[]> {
  const loops: Record<LoopKind, Span[]> = { hold: [], "sky-area": [] };
  function add(kind: LoopKind, startUs: number, endUs: number) {
    if (endUs <= startUs) return;
    const last = loops[kind].at(-1);
    if (last && last.endUs >= startUs) last.endUs = Math.max(last.endUs, endUs);
    else loops[kind].push({ startUs, endUs });
  }
  const ground = automatic(chart.mode, "hold");
  const sky = automatic(chart.mode, "sky");
  for (const step of chart.steps) {
    if (ground && step.kind === "holdStart") {
      add("hold", step.at - chart.assistShiftUs, Math.min(chart.range.endUs, step.note.timeUs + step.note.durationUs));
    } else if (sky && step.kind === "skyStart") {
      add("sky-area", step.span.startUs, step.span.endUs + (step.span.bridgeGapUs ?? 0));
    }
  }
  return loops;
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
  private readonly loops = new Map<LoopKind, AudioBufferSourceNode>();
  private played = new Uint8Array(0);
  private readonly onset = new Map<string, number>();
  private readonly assist = new WeakMap<PlayChart, Record<LoopKind, Span[]>>();
  private readonly cursor = { hold: 0, "sky-area": 0 };
  private skyLinked = false;
  private loading?: Promise<void>;
  private step = 0;
  private nextBeat = 0;
  private nextBeatUs = Infinity;
  private gain = 0;
  private notesEnabled = false;
  private readonly levels: Record<Family, number> = { tap: 1, hold: 1, flick: 1, sky: 1 };
  private timing?: TimingMap;
  private limiter?: WaveShaperNode;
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

  prepareChart(chart: PlayChart): void {
    if (chart.mode !== "manual" && !this.assist.has(chart)) this.assist.set(chart, assistedLoops(chart));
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
    gain.connect(feedback && this.limiter ? this.limiter : context.destination);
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
    this.onset.clear();
    this.skyLinked = false;
    this.limiter?.disconnect();
    this.limiter = undefined;
    this.clock = undefined;
    this.timing = undefined;
    this.notesEnabled = false;
  }

  start(clock: ChartClock, chart: PlayChart, prefs: PlaytestPreferences, resume = false, whole = false): void {
    this.stop();
    this.clock = clock;
    this.gain = prefs.masterVolume * prefs.feedbackVolume;
    this.levels.tap = prefs.tapVolume;
    this.levels.hold = prefs.holdVolume;
    this.levels.flick = prefs.flickVolume;
    this.levels.sky = prefs.skyVolume;
    // The release's offset mute covers all note sounds, including assistance
    // and sustained loops. It must not mute the song or the practice click.
    this.notesEnabled = this.gain > 0 && !hitSoundsMuted(prefs.audioOffsetUs) && Object.values(this.levels).some(Boolean);
    if (!resume && this.notesEnabled) {
      if (this.played.length !== chart.targets.length) this.played = new Uint8Array(chart.targets.length);
      else this.played.fill(0);
    }
    const { music, context } = this.resources;
    const cue = music && clock.music(music.duration, chart.range.endUs, whole);
    const musicGain = prefs.masterVolume * prefs.musicVolume;
    if (music && cue && musicGain) {
      const source = this.voice(music, musicGain, chart.rate, false, false);
      source.start(cue.when, cue.offset);
      source.stop(cue.stop);
    }
    if (!this.gain || (!this.notesEnabled && !prefs.metronome)) return;
    this.limiter = context.createWaveShaper();
    this.limiter.curve = FEEDBACK_CURVE;
    this.limiter.oversample = "none";
    this.limiter.connect(context.destination);
    const firstUs = clock.anchorUs + (resume ? 1 : 0);
    if (prefs.metronome) {
      this.timing = new TimingMap(chart.source);
      this.seekBeat(this.timing, firstUs);
    }
    this.prepareChart(chart);
    this.cursor.hold = this.cursor["sky-area"] = 0;
    // Never schedule manual hits from the preview chart.
    let lo = 0;
    let hi = chart.steps.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (chart.steps[mid].at < firstUs + chart.assistShiftUs) lo = mid + 1;
      else hi = mid;
    }
    this.step = lo;
    this.schedule(chart);
  }

  private sound(kind: HitSoundKind, family: Family | "metronome", when?: number, loop = false) {
    // A Hold head can reuse a Tap sample, and both sustained families reuse
    // the tick. Select the volume by note ownership, not by sample file.
    const click = family === "metronome";
    const gain = this.gain * (click ? 0.65 : this.levels[family]);
    const buffer = this.buffers.get(kind);
    if (!gain || !buffer || this.voices.size >= 96) return;
    const start = Math.max(this.resources.context.currentTime, when ?? 0);
    if (!loop && !click) {
      // Coalesce simultaneous attacks of one kind, without suppressing
      // manual feedback because a future assisted tick is already scheduled.
      const key = (when === undefined ? "" : "assist-") + family + "-" + kind;
      const us = Math.round(start * 1_000_000);
      if (us - (this.onset.get(key) ?? -Infinity) <= 10_000) return;
      this.onset.set(key, us);
    }
    const source = this.voice(buffer, gain * HIT_SOUND_GAIN_BY_KIND[kind], click ? 1.35 : 1, loop);
    source.start(start);
    return source;
  }

  private scheduleLoops(spans: Span[], kind: LoopKind, clock: ChartClock, now: number, horizon: number) {
    let i = this.cursor[kind];
    if (!i && spans.length && spans[0].endUs <= clock.anchorUs) {
      let hi = spans.length;
      while (i < hi) {
        const mid = (i + hi) >>> 1;
        if (spans[mid].endUs <= clock.anchorUs) i = mid + 1;
        else hi = mid;
      }
    }
    while (i < spans.length && spans[i].startUs <= horizon) {
      const { startUs, endUs } = spans[i++];
      const start = Math.max(now, clock.anchorContext, clock.contextAt(startUs));
      const stop = clock.contextAt(endUs);
      if (stop <= start) continue;
      this.sound(kind, kind === "hold" ? "hold" : "sky", start, true)?.stop(stop);
      if (kind === "sky-area" && startUs >= clock.anchorUs) this.sound("sky", "sky", start);
    }
    this.cursor[kind] = i;
  }

  private seekBeat(timing: TimingMap, firstUs: number) {
    // Include the exact boundary. Editorial beat snapping would skip it at low BPM.
    this.nextBeat = Math.floor(timing.beatAt(firstUs - 1)) + 1;
    this.nextBeatUs = timing.timeAtBeat(this.nextBeat);
  }

  /** Look ahead only for labelled assists and the optional metronome. */
  schedule(chart: PlayChart): void {
    const clock = this.clock;
    if (!clock || !this.gain) return;
    const now = this.resources.context.currentTime;
    const horizon = clock.chartAt(now + 0.12);
    const spans = this.notesEnabled && this.assist.get(chart);
    if (spans) {
      this.scheduleLoops(spans.hold, "hold", clock, now, horizon);
      this.scheduleLoops(spans["sky-area"], "sky-area", clock, now, horizon);
      while (this.step < chart.steps.length && chart.steps[this.step].at <= horizon + chart.assistShiftUs) {
        const step = chart.steps[this.step++];
        if (step.kind !== "assist") continue;
        const when = clock.contextAt(step.target.timeUs);
        if (when >= now - 0.05) this.sound(hitKind(step.target), step.target.family, Math.max(now, when));
      }
    }
    if (this.timing && this.nextBeatUs <= horizon && this.nextBeatUs < chart.range.endUs) {
      const nowUs = clock.chartAt(now);
      if (this.nextBeatUs < nowUs) this.seekBeat(this.timing, nowUs);
      for (let i = 0; i < 64 && this.nextBeatUs <= horizon && this.nextBeatUs < chart.range.endUs; i++) {
        this.sound("tick", "metronome", clock.contextAt(this.nextBeatUs));
        this.nextBeatUs = this.timing.timeAtBeat(++this.nextBeat);
      }
    }
  }

  hits(events: readonly Judgement[], horizonUs: number, rate: number): void {
    if (!this.clock || !this.notesEnabled) return;
    for (const { target, grade, auto, decidedUs } of events) {
      if (auto || grade === "break" || this.played[target.index]) continue;
      this.played[target.index] = 1;
      // A rollback may correct old statistics, but must not replay old sounds.
      if (horizonUs - decidedUs <= 100_000 * rate) this.sound(hitKind(target), target.family);
    }
  }

  private sustain(kind: LoopKind, enabled: boolean): void {
    const loop = this.loops.get(kind);
    if (kind === "sky-area") {
      if (enabled && !this.skyLinked) this.sound("sky", "sky");
      this.skyLinked = enabled;
    }
    if (enabled && !loop) {
      const voice = this.sound(kind, kind === "hold" ? "hold" : "sky", undefined, true);
      if (voice) this.loops.set(kind, voice);
    } else if (!enabled && loop) {
      this.remove(loop, true);
      this.loops.delete(kind);
    }
  }

  syncSustains(session: PlaySession): void {
    if (!this.clock || !this.notesEnabled) return;
    const { mode } = session.chart;
    const { sky, x, ground } = session.state;
    let holding = false;
    if (this.levels.hold && !automatic(mode, "hold")) for (const note of ground.active) {
      if (ground.sustaining(note)) {
        holding = true;
        break;
      }
    }
    let linked = false;
    if (this.levels.sky && !automatic(mode, "sky")) for (const area of sky.values()) {
      if (area.at(session.timeUs, x).linked) {
        linked = true;
        break;
      }
    }
    // A render inside a connected gap should neither stop a live loop nor
    // invent an attack for a segment that never had a link.
    if (!linked && this.skyLinked) for (const last of session.state.bridgedFields.values()) {
      if (last.linked) { linked = true; break; }
    }
    this.sustain("hold", holding);
    this.sustain("sky-area", linked);
  }

  calibration(count: number, interval: number, masterVolume = 1): number {
    this.stop();
    if (!masterVolume) throw new Error("请调高试玩主音量再开始校准。");
    const buffer = this.buffers.get("tick");
    if (!buffer) throw new Error("校准所需的按键音未载入。");
    const first = this.resources.context.currentTime + 0.6;
    for (let i = 0; i < count; i++) this.voice(buffer, 0.65 * masterVolume, 1, false, false).start(first + i * interval);
    return first;
  }
}
