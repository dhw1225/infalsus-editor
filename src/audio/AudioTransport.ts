import {
  HitSoundScheduleCursor,
  hitSoundContextTime,
  type HitSoundEvent,
  type HitSoundKind,
} from "../core/hitSounds";
import { normalizePlaybackRate } from "../core/editorControls";
import { HIT_SOUND_GAIN_BY_KIND, loadHitSoundBuffer } from "./hitSoundAssets";
import { DEFAULT_HIT_SOUND_VOLUME, normalizeHitSoundVolume } from "./hitSoundPreferences";
import {
  buildWaveformData,
  type WaveformData,
} from "./waveform";
import type { LoopRange } from "../core/timeline";

export interface AudioLoadResult {
  name: string;
  durationUs: number;
  waveform: WaveformData;
}

type EndListener = () => void;
type HitSoundListener = (event: HitSoundEvent) => void;
export type HitSoundBufferLoader = (context: AudioContext, kind: HitSoundKind) => Promise<AudioBuffer>;

export interface AudioTransportOptions {
  hitSoundBufferLoader?: HitSoundBufferLoader;
}

const HIT_SOUND_SCHEDULE_INTERVAL_MS = 25;
const HIT_SOUND_LOOKAHEAD_MS = 120;
const MIN_CHART_TIME_US = -5_000_000;

export class AudioTransport {
  private context?: AudioContext;
  private musicGain?: GainNode;
  private hitSoundGain?: GainNode;
  private hitSoundKindGains = new Map<HitSoundKind, GainNode>();
  private hitSoundCompressor?: DynamicsCompressorNode;
  private buffer?: AudioBuffer;
  private source?: AudioBufferSourceNode;
  private hitSoundBuffers = new Map<HitSoundKind, AudioBuffer>();
  private scheduledHitSounds = new Set<AudioBufferSourceNode>();
  private scheduledHitSoundEvents = new Set<string>();
  private hitSoundEvents: readonly HitSoundEvent[] = [];
  private hitSoundCursor = new HitSoundScheduleCursor();
  private hitSoundTimer?: ReturnType<typeof setInterval>;
  private anchorContextTime = 0;
  private anchorChartUs = 0;
  private pausedAtUs = 0;
  private rate = 1;
  private loopRange?: LoopRange;
  private hitSoundVolume = DEFAULT_HIT_SOUND_VOLUME;
  private playing = false;
  private operationGeneration = 0;
  private endListeners = new Set<EndListener>();
  private hitSoundListeners = new Set<HitSoundListener>();
  private readonly hitSoundBufferLoader: HitSoundBufferLoader;

  constructor(options: AudioTransportOptions = {}) {
    this.hitSoundBufferLoader = options.hitSoundBufferLoader ?? loadHitSoundBuffer;
  }

  private getContext(): AudioContext {
    if (!this.context) {
      this.context = new AudioContext({ latencyHint: "interactive" });
      this.musicGain = this.context.createGain();
      this.musicGain.gain.value = 1;
      this.musicGain.connect(this.context.destination);

      this.hitSoundGain = this.context.createGain();
      this.hitSoundGain.gain.value = this.hitSoundVolume;
      for (const [kind, gainValue] of Object.entries(HIT_SOUND_GAIN_BY_KIND) as Array<[HitSoundKind, number]>) {
        if (gainValue === 1) continue;
        const gain = this.context.createGain();
        gain.gain.value = gainValue;
        gain.connect(this.hitSoundGain);
        this.hitSoundKindGains.set(kind, gain);
      }
      this.hitSoundCompressor = this.context.createDynamicsCompressor();
      this.hitSoundCompressor.threshold.value = -12;
      this.hitSoundCompressor.knee.value = 12;
      this.hitSoundCompressor.ratio.value = 8;
      this.hitSoundCompressor.attack.value = 0.002;
      this.hitSoundCompressor.release.value = 0.08;
      this.hitSoundGain.connect(this.hitSoundCompressor);
      this.hitSoundCompressor.connect(this.context.destination);
    }
    return this.context;
  }

  async load(file: File): Promise<AudioLoadResult> {
    this.stopPlayback();
    const context = this.getContext();
    const data = await file.arrayBuffer();
    this.buffer = await context.decodeAudioData(data.slice(0));
    this.pausedAtUs = 0;
    this.anchorChartUs = 0;
    return {
      name: file.name,
      durationUs: Math.round(this.buffer.duration * 1_000_000),
      waveform: await createWaveformData(this.buffer),
    };
  }

  hasAudio(): boolean {
    return this.buffer !== undefined;
  }

  unload(): void {
    this.stopPlayback();
    this.buffer = undefined;
    this.pausedAtUs = 0;
    this.anchorChartUs = 0;
  }

  durationUs(): number {
    return Math.round((this.buffer?.duration ?? 0) * 1_000_000);
  }

  isPlaying(): boolean {
    return this.playing;
  }

  currentTimeUs(): number {
    if (!this.playing || !this.context) return this.pausedAtUs;
    const currentUs = this.loopedTimeUs(this.rawCurrentTimeUs());
    return this.buffer && !this.loopRange ? Math.min(this.durationUs(), currentUs) : currentUs;
  }

  async play(fromUs = this.pausedAtUs): Promise<void> {
    const generation = ++this.operationGeneration;
    const context = this.getContext();
    await context.resume();
    if (generation !== this.operationGeneration) return;

    await this.ensureHitSoundBuffers();
    if (generation !== this.operationGeneration) return;

    this.stopMusicSource();
    this.stopHitSoundScheduler();
    this.cancelHitSounds();
    this.anchorContextTime = context.currentTime;
    this.anchorChartUs = this.normalizePlaybackStart(this.clampPosition(fromUs));
    this.pausedAtUs = this.anchorChartUs;
    this.playing = true;

    if (this.buffer && this.anchorChartUs >= this.durationUs()) {
      this.playing = false;
      return;
    }

    if (this.buffer && this.anchorChartUs < this.durationUs()) {
      const source = context.createBufferSource();
      source.buffer = this.buffer;
      source.playbackRate.value = this.rate;
      if (this.loopRange) {
        source.loop = true;
        source.loopStart = this.loopRange.startUs / 1_000_000;
        source.loopEnd = this.loopRange.endUs / 1_000_000;
      }
      source.connect(this.musicGain!);
      source.onended = () => {
        if (!this.playing || this.source !== source) return;
        this.source = undefined;
        source.disconnect();
        this.playing = false;
        this.pausedAtUs = this.durationUs();
        this.stopHitSoundScheduler();
        this.cancelHitSounds();
        for (const listener of this.endListeners) listener();
      };
      this.source = source;
      if (this.anchorChartUs < 0) {
        source.start(context.currentTime + (-this.anchorChartUs / 1_000_000 / this.rate), 0);
      } else {
        source.start(0, this.anchorChartUs / 1_000_000);
      }
    }

    this.hitSoundCursor.reset(this.anchorChartUs);
    this.scheduleHitSoundWindow();
    this.hitSoundTimer = setInterval(
      () => this.scheduleHitSoundWindow(),
      HIT_SOUND_SCHEDULE_INTERVAL_MS,
    );
  }

  pause(): number {
    if (!this.playing) {
      ++this.operationGeneration;
      this.stopMusicSource();
      this.stopHitSoundScheduler();
      this.cancelHitSounds();
      return this.pausedAtUs;
    }
    this.pausedAtUs = this.currentTimeUs();
    this.stopPlayback(false);
    return this.pausedAtUs;
  }

  seek(timeUs: number): void {
    const wasPlaying = this.playing;
    this.pause();
    this.pausedAtUs = this.clampPosition(timeUs);
    this.hitSoundCursor.reset(this.pausedAtUs);
    if (wasPlaying) void this.play(this.pausedAtUs);
  }

  setPlaybackRate(rate: number): void {
    const normalized = normalizePlaybackRate(rate);
    if (normalized === undefined || normalized === this.rate) return;
    const wasPlaying = this.playing;
    const position = this.pause();
    this.rate = normalized;
    if (wasPlaying) void this.play(position);
  }

  setLoopRange(range?: LoopRange): void {
    let nextRange: LoopRange | undefined;
    if (range && Number.isFinite(range.startUs) && Number.isFinite(range.endUs)) {
      const lower = this.buffer ? 0 : MIN_CHART_TIME_US;
      const upper = this.buffer ? this.durationUs() : Number.MAX_SAFE_INTEGER;
      const startUs = Math.max(lower, Math.min(Math.round(range.startUs), Math.round(range.endUs)));
      const endUs = Math.min(upper, Math.max(Math.round(range.startUs), Math.round(range.endUs)));
      if (endUs - startUs >= 10_000) nextRange = { startUs, endUs };
    }
    if (nextRange?.startUs === this.loopRange?.startUs && nextRange?.endUs === this.loopRange?.endUs) return;
    const wasPlaying = this.playing;
    const positionUs = this.currentTimeUs();
    if (wasPlaying) this.pause();
    this.loopRange = nextRange;
    this.pausedAtUs = this.normalizePlaybackStart(this.clampPosition(positionUs));
    this.hitSoundCursor.reset(this.pausedAtUs);
    if (wasPlaying) void this.play(this.pausedAtUs);
  }

  setHitSoundVolume(volume: number): void {
    this.hitSoundVolume = normalizeHitSoundVolume(volume);
    if (this.context && this.hitSoundGain) {
      this.hitSoundGain.gain.setValueAtTime(this.hitSoundVolume, this.context.currentTime);
    }
  }

  setHitSoundEvents(events: readonly HitSoundEvent[]): void {
    const positionUs = this.currentTimeUs();
    this.hitSoundEvents = [...events];
    this.cancelHitSounds();
    this.hitSoundCursor.replace(this.hitSoundEvents, positionUs);
    if (this.playing) void this.prepareHitSoundSchedule();
  }

  cancelHitSounds(): void {
    for (const source of this.scheduledHitSounds) {
      source.onended = null;
      try {
        source.stop();
      } catch {
        // An already-ended source may throw in some Web Audio implementations.
      }
      source.disconnect();
    }
    this.scheduledHitSounds.clear();
    this.scheduledHitSoundEvents.clear();
  }

  onEnded(listener: EndListener): () => void {
    this.endListeners.add(listener);
    return () => this.endListeners.delete(listener);
  }

  onHitSoundScheduled(listener: HitSoundListener): () => void {
    this.hitSoundListeners.add(listener);
    return () => this.hitSoundListeners.delete(listener);
  }

  private clampPosition(timeUs: number): number {
    const finiteTimeUs = Number.isFinite(timeUs) ? Math.round(timeUs) : 0;
    const lowerBounded = Math.max(MIN_CHART_TIME_US, finiteTimeUs);
    return this.buffer ? Math.min(this.durationUs(), lowerBounded) : lowerBounded;
  }

  private rawCurrentTimeUs(): number {
    if (!this.context) return this.pausedAtUs;
    const elapsedUs = (this.context.currentTime - this.anchorContextTime) * 1_000_000 * this.rate;
    return this.anchorChartUs + elapsedUs;
  }

  private loopedTimeUs(rawTimeUs: number): number {
    const loop = this.loopRange;
    if (!loop || rawTimeUs < loop.endUs) return rawTimeUs;
    const durationUs = loop.endUs - loop.startUs;
    const remainder = ((rawTimeUs - loop.startUs) % durationUs + durationUs) % durationUs;
    return loop.startUs + remainder;
  }

  private normalizePlaybackStart(timeUs: number): number {
    const loop = this.loopRange;
    if (!loop || timeUs < loop.endUs) return timeUs;
    return this.loopedTimeUs(timeUs);
  }

  private scheduleHitSoundWindow(): void {
    if (!this.playing || !this.context) return;
    if (this.loopRange) {
      this.scheduleLoopHitSoundWindow();
      return;
    }
    const currentUs = this.currentTimeUs();
    const horizonUs = currentUs + HIT_SOUND_LOOKAHEAD_MS * 1_000 * this.rate;
    for (const event of this.hitSoundCursor.activeAt(currentUs)) {
      this.scheduleHitSound(event, this.context.currentTime);
    }
    for (const event of this.hitSoundCursor.takeThrough(horizonUs)) {
      const when = hitSoundContextTime(
        event.timeUs,
        this.anchorChartUs,
        this.anchorContextTime,
        this.rate,
      );
      this.scheduleHitSound(event, Math.max(this.context.currentTime, when));
    }
  }

  private scheduleLoopHitSoundWindow(): void {
    const context = this.context;
    const loop = this.loopRange;
    if (!context || !loop) return;
    const rawStartUs = this.rawCurrentTimeUs();
    const rawEndUs = rawStartUs + HIT_SOUND_LOOKAHEAD_MS * 1_000 * this.rate;
    const loopDurationUs = loop.endUs - loop.startUs;
    const chartStartUs = this.loopedTimeUs(rawStartUs);
    const currentIteration = rawStartUs < loop.endUs
      ? 0
      : Math.max(1, Math.floor((rawStartUs - loop.startUs) / loopDurationUs));
    for (const event of this.hitSoundEvents) {
      if (event.endTimeUs === undefined
        || event.timeUs >= chartStartUs
        || event.endTimeUs <= chartStartUs) continue;
      const activeStartUs = currentIteration === 0 || event.timeUs >= loop.startUs
        ? event.timeUs
        : loop.startUs;
      const endChartUs = Math.min(event.endTimeUs, loop.endUs);
      const endWhen = context.currentTime
        + Math.max(1_000, endChartUs - chartStartUs) / 1_000_000 / this.rate;
      this.scheduleHitSound(
        event,
        context.currentTime,
        endWhen,
        `${event.id}@${currentIteration}:${activeStartUs}`,
      );
    }
    for (const event of this.hitSoundEvents) {
      const scheduleOccurrence = (rawEventUs: number, iteration: number, startAtUs = event.timeUs) => {
        if (rawEventUs < rawStartUs || rawEventUs > rawEndUs) return;
        const when = this.anchorContextTime
          + (rawEventUs - this.anchorChartUs) / 1_000_000 / this.rate;
        const eventDurationUs = event.endTimeUs === undefined
          ? undefined
          : Math.max(1_000, Math.min(event.endTimeUs, loop.endUs) - startAtUs);
        const endWhen = eventDurationUs === undefined
          ? undefined
          : when + eventDurationUs / 1_000_000 / this.rate;
        this.scheduleHitSound(
          event,
          Math.max(context.currentTime, when),
          endWhen,
          `${event.id}@${iteration}:${startAtUs}`,
        );
      };

      if (event.timeUs < loop.endUs) scheduleOccurrence(event.timeUs, 0);
      if (event.timeUs >= loop.startUs && event.timeUs < loop.endUs) {
        const firstIteration = Math.max(1, Math.ceil((rawStartUs - event.timeUs) / loopDurationUs));
        const lastIteration = Math.floor((rawEndUs - event.timeUs) / loopDurationUs);
        for (let iteration = firstIteration; iteration <= lastIteration; iteration += 1) {
          scheduleOccurrence(event.timeUs + iteration * loopDurationUs, iteration);
        }
      }
      if (event.endTimeUs !== undefined && event.timeUs < loop.startUs && event.endTimeUs > loop.startUs) {
        const firstIteration = Math.max(1, Math.ceil((rawStartUs - loop.startUs) / loopDurationUs));
        const lastIteration = Math.floor((rawEndUs - loop.startUs) / loopDurationUs);
        for (let iteration = firstIteration; iteration <= lastIteration; iteration += 1) {
          scheduleOccurrence(loop.startUs + iteration * loopDurationUs, iteration, loop.startUs);
        }
      }
    }
  }

  private scheduleHitSound(
    event: HitSoundEvent,
    when: number,
    explicitEndWhen?: number,
    occurrenceId = event.id,
  ): void {
    if (this.scheduledHitSoundEvents.has(occurrenceId)) return;
    const context = this.getContext();
    const buffer = this.hitSoundBuffers.get(event.kind);
    if (!buffer) return;
    const startWhen = Math.max(context.currentTime, when);
    const endWhen = explicitEndWhen ?? (event.endTimeUs === undefined
      ? undefined
      : hitSoundContextTime(
        event.endTimeUs,
        this.anchorChartUs,
        this.anchorContextTime,
        this.rate,
      ));
    if (endWhen !== undefined && endWhen <= startWhen) return;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = event.endTimeUs !== undefined;
    source.connect(this.hitSoundKindGains.get(event.kind) ?? this.hitSoundGain!);
    source.onended = () => {
      this.scheduledHitSounds.delete(source);
      this.scheduledHitSoundEvents.delete(occurrenceId);
      source.disconnect();
    };
    this.scheduledHitSounds.add(source);
    this.scheduledHitSoundEvents.add(occurrenceId);
    source.start(startWhen);
    if (endWhen !== undefined) source.stop(Math.max(startWhen + 0.001, endWhen));
    for (const listener of this.hitSoundListeners) listener(event);
  }

  private async ensureHitSoundBuffers(): Promise<void> {
    if (this.hitSoundEvents.length === 0) return;
    const context = this.getContext();
    const kinds = new Set(this.hitSoundEvents.map((event) => event.kind));
    await Promise.all([...kinds].map(async (kind) => {
      if (this.hitSoundBuffers.has(kind)) return;
      try {
        const buffer = await this.hitSoundBufferLoader(context, kind);
        this.hitSoundBuffers.set(kind, buffer);
      } catch {
        // Missing optional key-sound assets must not prevent music preview.
      }
    }));
  }

  private async prepareHitSoundSchedule(): Promise<void> {
    const generation = this.operationGeneration;
    await this.ensureHitSoundBuffers();
    if (generation === this.operationGeneration) this.scheduleHitSoundWindow();
  }

  private stopPlayback(resetPosition = true): void {
    ++this.operationGeneration;
    this.playing = false;
    this.stopMusicSource();
    this.stopHitSoundScheduler();
    this.cancelHitSounds();
    if (resetPosition) this.hitSoundCursor.reset(this.pausedAtUs);
  }

  private stopHitSoundScheduler(): void {
    if (this.hitSoundTimer !== undefined) {
      clearInterval(this.hitSoundTimer);
      this.hitSoundTimer = undefined;
    }
  }

  private stopMusicSource(): void {
    if (!this.source) return;
    const source = this.source;
    this.source = undefined;
    source.onended = null;
    try {
      source.stop();
    } catch {
      // An unstarted or already-ended AudioBufferSourceNode may throw.
    }
    source.disconnect();
  }
}

function createWaveformDataSync(buffer: AudioBuffer): WaveformData {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index));
  return buildWaveformData(channels, buffer.sampleRate);
}

async function createWaveformData(buffer: AudioBuffer): Promise<WaveformData> {
  if (typeof Worker === "undefined") return createWaveformDataSync(buffer);
  const channels = Array.from(
    { length: buffer.numberOfChannels },
    (_, index) => buffer.getChannelData(index).slice(),
  );
  const transfer = channels.map((channel) => channel.buffer);
  const worker = new Worker(new URL("../workers/waveform.worker.ts", import.meta.url), { type: "module" });
  return new Promise<WaveformData>((resolve) => {
    worker.onmessage = (event: MessageEvent<WaveformData>) => {
      resolve(event.data);
      worker.terminate();
    };
    worker.onerror = () => {
      resolve(createWaveformDataSync(buffer));
      worker.terminate();
    };
    worker.postMessage({ channels, sampleRate: buffer.sampleRate }, transfer);
  });
}

export const audioTransport = new AudioTransport();
