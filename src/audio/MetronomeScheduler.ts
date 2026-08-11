import { TimingMap, type ChartV1, type GridLine, type LoopRange } from "../core";
import type { HitSoundPlaybackState } from "./HitSoundScheduler";
import {
  DEFAULT_METRONOME_VOLUME,
  normalizeMetronomeVolume,
} from "./metronomePreferences";

export interface ScheduledMetronomeBeat extends GridLine {
  iteration: number;
}

type MetronomeListener = (beat: ScheduledMetronomeBeat) => void;
const SCHEDULE_INTERVAL_MS = 25;
const LOOKAHEAD_MS = 120;

interface ScheduleSlice {
  chartStartUs: number;
  chartEndUs: number;
  rawOffsetUs: number;
  iteration: number;
  includeStart: boolean;
}

function loopScheduleSlices(rawStartUs: number, rawEndUs: number, loop: LoopRange): ScheduleSlice[] {
  const slices: ScheduleSlice[] = [];
  const durationUs = loop.endUs - loop.startUs;
  if (rawStartUs < loop.endUs) {
    slices.push({
      chartStartUs: rawStartUs,
      chartEndUs: Math.min(rawEndUs, loop.endUs),
      rawOffsetUs: 0,
      iteration: 0,
      includeStart: true,
    });
  }
  if (rawEndUs < loop.endUs) return slices;
  const firstIteration = Math.max(1, Math.floor((Math.max(rawStartUs, loop.endUs) - loop.endUs) / durationUs) + 1);
  const lastIteration = Math.floor((rawEndUs - loop.endUs) / durationUs) + 1;
  for (let iteration = firstIteration; iteration <= lastIteration; iteration += 1) {
    const rawLoopStartUs = loop.endUs + (iteration - 1) * durationUs;
    const rawSliceStartUs = Math.max(rawStartUs, rawLoopStartUs);
    const rawSliceEndUs = Math.min(rawEndUs, rawLoopStartUs + durationUs);
    if (rawSliceEndUs < rawSliceStartUs) continue;
    slices.push({
      chartStartUs: loop.startUs + (rawSliceStartUs - rawLoopStartUs),
      chartEndUs: loop.startUs + (rawSliceEndUs - rawLoopStartUs),
      rawOffsetUs: rawLoopStartUs - loop.startUs,
      iteration,
      includeStart: rawSliceStartUs === rawLoopStartUs,
    });
  }
  return slices;
}

export class MetronomeScheduler {
  private timing?: TimingMap;
  private enabled = false;
  private volume = DEFAULT_METRONOME_VOLUME;
  private gain?: GainNode;
  private normalBuffer?: AudioBuffer;
  private accentBuffer?: AudioBuffer;
  private timer?: ReturnType<typeof setInterval>;
  private scheduledSources = new Set<AudioBufferSourceNode>();
  private scheduledOccurrences = new Set<string>();
  private listeners = new Set<MetronomeListener>();

  constructor(
    private readonly getContext: () => AudioContext,
    private readonly getPlaybackState: () => HitSoundPlaybackState,
  ) {}

  replaceChart(chart?: ChartV1): void {
    this.timing = chart ? new TimingMap(chart) : undefined;
    this.cancel();
    this.scheduleWindow();
  }

  setEnabled(enabled: boolean): void {
    if (enabled === this.enabled) return;
    this.enabled = enabled;
    if (!enabled) this.stop();
    else if (this.getPlaybackState().playing) this.start();
  }

  setVolume(volume: number): void {
    this.volume = normalizeMetronomeVolume(volume);
    if (this.gain) {
      const context = this.getContext();
      this.gain.gain.setValueAtTime(this.volume, context.currentTime);
    }
  }

  start(): void {
    this.stopTimer();
    if (!this.enabled) return;
    this.scheduleWindow();
    this.timer = setInterval(() => this.scheduleWindow(), SCHEDULE_INTERVAL_MS);
  }

  stop(): void {
    this.stopTimer();
    this.cancel();
  }

  onScheduled(listener: MetronomeListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private ensureGraph(context: AudioContext): void {
    if (!this.gain) {
      this.gain = context.createGain();
      this.gain.gain.value = this.volume;
      this.gain.connect(context.destination);
    }
    this.normalBuffer ??= this.createClickBuffer(context, 1_000, 0.03, 0.7);
    this.accentBuffer ??= this.createClickBuffer(context, 1_500, 0.04, 1);
  }

  private createClickBuffer(context: AudioContext, frequency: number, durationSeconds: number, amplitude: number): AudioBuffer {
    const length = Math.max(1, Math.round(context.sampleRate * durationSeconds));
    const buffer = context.createBuffer(1, length, context.sampleRate);
    const channel = buffer.getChannelData(0);
    for (let index = 0; index < length; index += 1) {
      const time = index / context.sampleRate;
      const envelope = Math.exp(-8 * index / length);
      channel[index] = Math.sin(2 * Math.PI * frequency * time) * envelope * amplitude;
    }
    return buffer;
  }

  private scheduleWindow(): void {
    const timing = this.timing;
    const state = this.getPlaybackState();
    if (!this.enabled || !timing || !state.playing) return;
    const rawStartUs = state.rawCurrentTimeUs;
    const rawEndUs = rawStartUs + LOOKAHEAD_MS * 1_000 * state.rate;
    const slices = state.loopRange
      ? loopScheduleSlices(rawStartUs, rawEndUs, state.loopRange)
      : [{
        chartStartUs: state.currentTimeUs,
        chartEndUs: state.currentTimeUs + LOOKAHEAD_MS * 1_000 * state.rate,
        rawOffsetUs: rawStartUs - state.currentTimeUs,
        iteration: 0,
        includeStart: true,
      }];
    for (const slice of slices) this.scheduleSlice(timing, slice, rawStartUs, state.rate, state.loopRange);
  }

  private scheduleSlice(
    timing: TimingMap,
    slice: ScheduleSlice,
    rawStartUs: number,
    rate: number,
    loop?: LoopRange,
  ): void {
    if (slice.chartEndUs < slice.chartStartUs) return;
    const context = this.getContext();
    const lines = timing.gridLines(slice.chartStartUs - 1, slice.chartEndUs, 1);
    for (const line of lines) {
      if (line.timeUs < slice.chartStartUs || (!slice.includeStart && line.timeUs === slice.chartStartUs)) continue;
      if (loop && line.timeUs >= loop.endUs) continue;
      const rawBeatUs = line.timeUs + slice.rawOffsetUs;
      // Enabling, seeking or rebuilding on an exact grid boundary starts at
      // the next real beat instead of backfilling a click at the playhead.
      if (rawBeatUs <= rawStartUs) continue;
      const occurrenceId = `${slice.iteration}:${line.timeUs}`;
      if (this.scheduledOccurrences.has(occurrenceId)) continue;
      const when = context.currentTime + (rawBeatUs - rawStartUs) / 1_000_000 / rate;
      this.scheduleBeat({ ...line, iteration: slice.iteration }, Math.max(context.currentTime, when), occurrenceId);
    }
  }

  private scheduleBeat(beat: ScheduledMetronomeBeat, when: number, occurrenceId: string): void {
    const context = this.getContext();
    this.ensureGraph(context);
    const source = context.createBufferSource();
    source.buffer = beat.major ? this.accentBuffer! : this.normalBuffer!;
    source.connect(this.gain!);
    source.onended = () => {
      this.scheduledSources.delete(source);
      this.scheduledOccurrences.delete(occurrenceId);
      source.disconnect();
    };
    this.scheduledSources.add(source);
    this.scheduledOccurrences.add(occurrenceId);
    source.start(when);
    for (const listener of this.listeners) listener(beat);
  }

  private cancel(): void {
    for (const source of this.scheduledSources) {
      source.onended = null;
      try {
        source.stop();
      } catch {
        // An already-ended source may throw.
      }
      source.disconnect();
    }
    this.scheduledSources.clear();
    this.scheduledOccurrences.clear();
  }

  private stopTimer(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
  }
}
