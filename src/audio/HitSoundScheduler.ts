import {
  HitSoundScheduleCursor,
  hitSoundContextTime,
  type HitSoundEvent,
  type HitSoundKind,
} from "../core/hitSounds";
import type { LoopRange } from "../core/timeline";
import { HIT_SOUND_GAIN_BY_KIND, loadHitSoundBuffer } from "./hitSoundAssets";
import { DEFAULT_HIT_SOUND_VOLUME, normalizeHitSoundVolume } from "./hitSoundPreferences";

export type HitSoundBufferLoader = (
  context: AudioContext,
  kind: HitSoundKind,
) => Promise<AudioBuffer>;

export interface HitSoundPlaybackState {
  playing: boolean;
  currentTimeUs: number;
  rawCurrentTimeUs: number;
  anchorContextTime: number;
  anchorChartUs: number;
  rate: number;
  loopRange?: LoopRange;
}

type HitSoundListener = (event: HitSoundEvent) => void;

const SCHEDULE_INTERVAL_MS = 25;
const LOOKAHEAD_MS = 120;

export class HitSoundScheduler {
  private hitSoundGain?: GainNode;
  private kindGains = new Map<HitSoundKind, GainNode>();
  private compressor?: DynamicsCompressorNode;
  private buffers = new Map<HitSoundKind, AudioBuffer>();
  private scheduledSources = new Set<AudioBufferSourceNode>();
  private scheduledOccurrences = new Set<string>();
  private cursor = new HitSoundScheduleCursor();
  private timer?: ReturnType<typeof setInterval>;
  private volume = DEFAULT_HIT_SOUND_VOLUME;
  private listeners = new Set<HitSoundListener>();

  constructor(
    private readonly getContext: () => AudioContext,
    private readonly getPlaybackState: () => HitSoundPlaybackState,
    private readonly bufferLoader: HitSoundBufferLoader = loadHitSoundBuffer,
  ) {}

  setVolume(volume: number): void {
    this.volume = normalizeHitSoundVolume(volume);
    if (this.hitSoundGain) {
      const context = this.getContext();
      this.hitSoundGain.gain.setValueAtTime(this.volume, context.currentTime);
    }
  }

  replaceEvents(events: readonly HitSoundEvent[], positionUs: number): void {
    this.cancel();
    this.cursor.replace(events, positionUs);
  }

  resetCursor(positionUs: number): void {
    this.cursor.reset(positionUs);
  }

  onScheduled(listener: HitSoundListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async prepare(): Promise<void> {
    const events = this.cursor.allEvents();
    if (events.length === 0) return;
    const context = this.getContext();
    this.ensureGraph(context);
    const kinds = new Set(events.map((event) => event.kind));
    await Promise.all([...kinds].map(async (kind) => {
      if (this.buffers.has(kind)) return;
      try {
        const buffer = await this.bufferLoader(context, kind);
        this.buffers.set(kind, buffer);
      } catch {
        // Missing optional key-sound assets must not prevent music preview.
      }
    }));
  }

  start(positionUs: number): void {
    this.stopTimer();
    this.cursor.reset(positionUs);
    this.scheduleWindow();
    this.timer = setInterval(() => this.scheduleWindow(), SCHEDULE_INTERVAL_MS);
  }

  schedulePreparedWindow(): void {
    this.scheduleWindow();
  }

  stop(): void {
    this.stopTimer();
    this.cancel();
  }

  cancel(): void {
    for (const source of this.scheduledSources) {
      source.onended = null;
      try {
        source.stop();
      } catch {
        // An already-ended source may throw in some Web Audio implementations.
      }
      source.disconnect();
    }
    this.scheduledSources.clear();
    this.scheduledOccurrences.clear();
  }

  private ensureGraph(context: AudioContext): void {
    if (this.hitSoundGain) return;
    this.hitSoundGain = context.createGain();
    this.hitSoundGain.gain.value = this.volume;
    for (const [kind, gainValue] of Object.entries(HIT_SOUND_GAIN_BY_KIND) as Array<[HitSoundKind, number]>) {
      if (gainValue === 1) continue;
      const gain = context.createGain();
      gain.gain.value = gainValue;
      gain.connect(this.hitSoundGain);
      this.kindGains.set(kind, gain);
    }
    this.compressor = context.createDynamicsCompressor();
    this.compressor.threshold.value = -12;
    this.compressor.knee.value = 12;
    this.compressor.ratio.value = 8;
    this.compressor.attack.value = 0.002;
    this.compressor.release.value = 0.08;
    this.hitSoundGain.connect(this.compressor);
    this.compressor.connect(context.destination);
  }

  private scheduleWindow(): void {
    const state = this.getPlaybackState();
    if (!state.playing) return;
    if (state.loopRange) {
      this.scheduleLoopWindow(state);
      return;
    }
    const context = this.getContext();
    const horizonUs = state.currentTimeUs + LOOKAHEAD_MS * 1_000 * state.rate;
    for (const event of this.cursor.activeAt(state.currentTimeUs)) {
      this.schedule(event, context.currentTime, state);
    }
    for (const event of this.cursor.takeThrough(horizonUs)) {
      const when = hitSoundContextTime(
        event.timeUs,
        state.anchorChartUs,
        state.anchorContextTime,
        state.rate,
      );
      this.schedule(event, Math.max(context.currentTime, when), state);
    }
  }

  private scheduleLoopWindow(state: HitSoundPlaybackState): void {
    const context = this.getContext();
    const loop = state.loopRange;
    if (!loop) return;
    const rawStartUs = state.rawCurrentTimeUs;
    const rawEndUs = rawStartUs + LOOKAHEAD_MS * 1_000 * state.rate;
    const loopDurationUs = loop.endUs - loop.startUs;
    const chartStartUs = state.currentTimeUs;
    const currentIteration = rawStartUs < loop.endUs
      ? 0
      : Math.max(1, Math.floor((rawStartUs - loop.startUs) / loopDurationUs));
    for (const event of this.cursor.activeAt(chartStartUs)) {
      if (event.endTimeUs === undefined) continue;
      const activeStartUs = currentIteration === 0 || event.timeUs >= loop.startUs
        ? event.timeUs
        : loop.startUs;
      const endChartUs = Math.min(event.endTimeUs, loop.endUs);
      const endWhen = context.currentTime
        + Math.max(1_000, endChartUs - chartStartUs) / 1_000_000 / state.rate;
      this.schedule(
        event,
        context.currentTime,
        state,
        endWhen,
        `${event.id}@${currentIteration}:${activeStartUs}`,
      );
    }

    const scheduleOccurrence = (
      event: HitSoundEvent,
      rawEventUs: number,
      iteration: number,
      startAtUs = event.timeUs,
    ) => {
      if (rawEventUs < rawStartUs || rawEventUs > rawEndUs) return;
      const when = state.anchorContextTime
        + (rawEventUs - state.anchorChartUs) / 1_000_000 / state.rate;
      const eventDurationUs = event.endTimeUs === undefined
        ? undefined
        : Math.max(1_000, Math.min(event.endTimeUs, loop.endUs) - startAtUs);
      const endWhen = eventDurationUs === undefined
        ? undefined
        : when + eventDurationUs / 1_000_000 / state.rate;
      this.schedule(
        event,
        Math.max(context.currentTime, when),
        state,
        endWhen,
        `${event.id}@${iteration}:${startAtUs}`,
      );
    };

    if (rawStartUs < loop.endUs) {
      const initialEndUs = Math.min(rawEndUs, loop.endUs);
      for (const event of this.cursor.startingBetween(rawStartUs, initialEndUs)) {
        if (event.timeUs < loop.endUs) scheduleOccurrence(event, event.timeUs, 0);
      }
    }

    const firstIteration = Math.max(1, Math.ceil((rawStartUs - loop.endUs) / loopDurationUs));
    const lastIteration = Math.floor((rawEndUs - loop.startUs) / loopDurationUs);
    const crossingLoopStart = this.cursor.activeAt(loop.startUs)
      .filter((event) => event.timeUs < loop.startUs);
    for (let iteration = firstIteration; iteration <= lastIteration; iteration += 1) {
      const iterationOffsetUs = iteration * loopDurationUs;
      const rawLoopStartUs = loop.startUs + iterationOffsetUs;
      for (const event of crossingLoopStart) {
        scheduleOccurrence(event, rawLoopStartUs, iteration, loop.startUs);
      }
      const chartWindowStartUs = Math.max(loop.startUs, rawStartUs - iterationOffsetUs);
      const chartWindowEndUs = Math.min(loop.endUs, rawEndUs - iterationOffsetUs);
      for (const event of this.cursor.startingBetween(chartWindowStartUs, chartWindowEndUs)) {
        if (event.timeUs >= loop.startUs && event.timeUs < loop.endUs) {
          scheduleOccurrence(event, event.timeUs + iterationOffsetUs, iteration);
        }
      }
    }
  }

  private schedule(
    event: HitSoundEvent,
    when: number,
    state: HitSoundPlaybackState,
    explicitEndWhen?: number,
    occurrenceId = event.id,
  ): void {
    if (this.scheduledOccurrences.has(occurrenceId)) return;
    const context = this.getContext();
    this.ensureGraph(context);
    const buffer = this.buffers.get(event.kind);
    if (!buffer) return;
    const startWhen = Math.max(context.currentTime, when);
    const endWhen = explicitEndWhen ?? (event.endTimeUs === undefined
      ? undefined
      : hitSoundContextTime(
        event.endTimeUs,
        state.anchorChartUs,
        state.anchorContextTime,
        state.rate,
      ));
    if (endWhen !== undefined && endWhen <= startWhen) return;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = event.endTimeUs !== undefined;
    source.connect(this.kindGains.get(event.kind) ?? this.hitSoundGain!);
    source.onended = () => {
      this.scheduledSources.delete(source);
      this.scheduledOccurrences.delete(occurrenceId);
      source.disconnect();
    };
    this.scheduledSources.add(source);
    this.scheduledOccurrences.add(occurrenceId);
    source.start(startWhen);
    if (endWhen !== undefined) source.stop(Math.max(startWhen + 0.001, endWhen));
    for (const listener of this.listeners) listener(event);
  }

  private stopTimer(): void {
    if (this.timer === undefined) return;
    clearInterval(this.timer);
    this.timer = undefined;
  }
}
