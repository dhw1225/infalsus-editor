import { normalizePlaybackRate } from "../core/editorControls";
import type { HitSoundEvent } from "../core/hitSounds";
import type { LoopRange } from "../core/timeline";
import type { ChartV1 } from "../core/types";
import { decodeAudioFile } from "./audioDecoder";
import {
  HitSoundScheduler,
  type HitSoundBufferLoader,
  type HitSoundPlaybackState,
} from "./HitSoundScheduler";
import { normalizeHitSoundVolume } from "./hitSoundPreferences";
import {
  MIN_CHART_TIME_US,
  normalizePlaybackStart,
  normalizeTransportLoopRange,
  PlaybackClock,
} from "./PlaybackClock";
import { WebAudioMusicSource } from "./WebAudioMusicSource";
import { MetronomeScheduler, type ScheduledMetronomeBeat } from "./MetronomeScheduler";
import type { WaveformData } from "./waveform";

export interface AudioLoadResult {
  name: string;
  durationUs: number;
  waveform: WaveformData;
  transientTimesUs: Float64Array;
}

/** Raised when a newer load/unload/playback operation invalidates an in-flight decode. */
export class AudioLoadSupersededError extends Error {
  constructor() {
    super("音频载入已被较新的操作取代");
    this.name = "AudioLoadSupersededError";
  }
}

type EndListener = () => void;
type HitSoundListener = (event: HitSoundEvent) => void;
export type { HitSoundBufferLoader } from "./HitSoundScheduler";

export interface AudioTransportOptions {
  hitSoundBufferLoader?: HitSoundBufferLoader;
}

export class AudioTransport {
  private readonly musicSource = new WebAudioMusicSource();
  private readonly clock = new PlaybackClock();
  private readonly hitSoundScheduler: HitSoundScheduler;
  private readonly metronomeScheduler: MetronomeScheduler;
  private loadGeneration = 0;
  private playbackGeneration = 0;
  private playbackRequested = false;
  private endListeners = new Set<EndListener>();

  constructor(options: AudioTransportOptions = {}) {
    this.hitSoundScheduler = new HitSoundScheduler(
      () => this.musicSource.getContext(),
      () => this.hitSoundPlaybackState(),
      options.hitSoundBufferLoader,
    );
    this.metronomeScheduler = new MetronomeScheduler(
      () => this.musicSource.getContext(),
      () => this.hitSoundPlaybackState(),
    );
  }

  async load(file: File): Promise<AudioLoadResult> {
    this.stopPlayback();
    const generation = ++this.loadGeneration;
    const decoded = await decodeAudioFile(this.musicSource.getContext(), file);
    if (generation !== this.loadGeneration) throw new AudioLoadSupersededError();
    this.musicSource.setBuffer(decoded.buffer);
    this.clock.reset(0);
    return {
      name: decoded.name,
      durationUs: decoded.durationUs,
      waveform: decoded.waveform,
      transientTimesUs: decoded.transientTimesUs,
    };
  }

  hasAudio(): boolean {
    return this.musicSource.hasAudio();
  }

  /** Borrow only the context and decoded music. No preview source, clock or schedule is started. */
  playtestResources(): { context: AudioContext; music?: AudioBuffer } {
    return { context: this.musicSource.getContext(), music: this.musicSource.decodedBuffer() };
  }

  unload(): void {
    ++this.loadGeneration;
    this.stopPlayback();
    this.musicSource.setBuffer(undefined);
    this.clock.reset(0);
  }

  durationUs(): number {
    return this.musicSource.durationUs();
  }

  isPlaying(): boolean {
    return this.playbackRequested;
  }

  currentTimeUs(): number {
    const contextTime = this.clock.isPlaying()
      ? this.musicSource.getContext().currentTime
      : 0;
    return this.clock.currentTimeUs(
      contextTime,
      this.musicSource.hasAudio() ? this.durationUs() : undefined,
    );
  }

  async prepareForPlayback(): Promise<void> {
    await this.preparePlayback();
  }

  async play(fromUs = this.clock.snapshot().pausedAtUs): Promise<void> {
    this.playbackRequested = true;
    ++this.loadGeneration;
    const generation = ++this.playbackGeneration;
    const startUs = normalizePlaybackStart(
      this.clampPosition(fromUs),
      this.clock.currentLoopRange(),
    );
    if (this.musicSource.hasAudio() && startUs >= this.durationUs()) {
      this.musicSource.stop();
      this.hitSoundScheduler.stop();
      this.metronomeScheduler.stop();
      this.clock.pauseAt(this.durationUs());
      this.playbackRequested = false;
      for (const listener of this.endListeners) listener();
      return;
    }
    let context: AudioContext;
    try {
      context = await this.preparePlayback();
      if (generation !== this.playbackGeneration) return;
    } catch (error) {
      if (generation === this.playbackGeneration) this.playbackRequested = false;
      throw error;
    }

    this.musicSource.stop();
    this.hitSoundScheduler.stop();
    this.metronomeScheduler.stop();
    this.clock.start(context.currentTime, startUs);

    if (this.musicSource.hasAudio() && startUs < this.durationUs()) {
      this.musicSource.start({
        chartTimeUs: startUs,
        playbackRate: this.clock.playbackRate(),
        loopRange: this.clock.currentLoopRange(),
        onEnded: () => this.handleMusicEnded(),
      });
    }

    this.hitSoundScheduler.start(startUs);
    this.metronomeScheduler.start();
  }

  pause(): number {
    this.playbackRequested = false;
    return this.suspendPlayback(false);
  }

  seek(timeUs: number): number {
    const shouldResume = this.playbackRequested;
    this.suspendPlayback(false);
    const positionUs = this.clampPosition(timeUs);
    this.clock.setPausedPosition(positionUs);
    this.hitSoundScheduler.resetCursor(positionUs);
    if (shouldResume) void this.play(positionUs);
    return positionUs;
  }

  setPlaybackRate(rate: number): void {
    const normalized = normalizePlaybackRate(rate);
    if (normalized === undefined || normalized === this.clock.playbackRate()) return;
    const shouldResume = this.playbackRequested;
    const positionUs = this.suspendPlayback(false);
    this.clock.setPlaybackRate(normalized);
    if (shouldResume) void this.play(positionUs);
  }

  setLoopRange(range?: LoopRange): void {
    const nextRange = normalizeTransportLoopRange(
      range,
      this.musicSource.hasAudio() ? this.durationUs() : undefined,
    );
    const currentRange = this.clock.currentLoopRange();
    if (nextRange?.startUs === currentRange?.startUs && nextRange?.endUs === currentRange?.endUs) {
      return;
    }
    const shouldResume = this.playbackRequested;
    const positionUs = this.suspendPlayback(false);
    this.clock.setLoopRange(nextRange);
    const normalizedPositionUs = normalizePlaybackStart(this.clampPosition(positionUs), nextRange);
    this.clock.setPausedPosition(normalizedPositionUs);
    this.hitSoundScheduler.resetCursor(normalizedPositionUs);
    if (shouldResume) void this.play(normalizedPositionUs);
  }

  setHitSoundVolume(volume: number): void {
    this.hitSoundScheduler.setVolume(normalizeHitSoundVolume(volume));
  }

  setHitSoundEvents(events: readonly HitSoundEvent[]): void {
    const positionUs = this.currentTimeUs();
    this.hitSoundScheduler.replaceEvents(events, positionUs);
    if (!this.clock.isPlaying()) return;
    const generation = this.playbackGeneration;
    void this.hitSoundScheduler.prepare().then(() => {
      if (generation === this.playbackGeneration) {
        this.hitSoundScheduler.schedulePreparedWindow();
      }
    });
  }

  setMetronomeChart(chart?: ChartV1): void {
    this.metronomeScheduler.replaceChart(chart);
  }

  setMetronomeEnabled(enabled: boolean): void {
    this.metronomeScheduler.setEnabled(enabled);
  }

  setMetronomeVolume(volume: number): void {
    this.metronomeScheduler.setVolume(volume);
  }

  cancelHitSounds(): void {
    this.hitSoundScheduler.cancel();
  }

  onEnded(listener: EndListener): () => void {
    this.endListeners.add(listener);
    return () => this.endListeners.delete(listener);
  }

  onHitSoundScheduled(listener: HitSoundListener): () => void {
    return this.hitSoundScheduler.onScheduled(listener);
  }

  onMetronomeScheduled(listener: (beat: ScheduledMetronomeBeat) => void): () => void {
    return this.metronomeScheduler.onScheduled(listener);
  }

  private clampPosition(timeUs: number): number {
    const finiteTimeUs = Number.isSafeInteger(timeUs)
      ? timeUs
      : Number.isFinite(timeUs)
        ? Math.max(Number.MIN_SAFE_INTEGER, Math.min(Number.MAX_SAFE_INTEGER, Math.round(timeUs)))
        : 0;
    const lowerBounded = Math.max(MIN_CHART_TIME_US, finiteTimeUs);
    return this.musicSource.hasAudio()
      ? Math.min(this.durationUs(), lowerBounded)
      : lowerBounded;
  }

  private async preparePlayback(): Promise<AudioContext> {
    const context = await this.musicSource.resume();
    await this.hitSoundScheduler.prepare();
    return context;
  }

  private hitSoundPlaybackState(): HitSoundPlaybackState {
    const snapshot = this.clock.snapshot();
    const context = this.musicSource.getContext();
    return {
      playing: snapshot.playing,
      currentTimeUs: this.clock.currentTimeUs(
        context.currentTime,
        this.musicSource.hasAudio() ? this.durationUs() : undefined,
      ),
      rawCurrentTimeUs: this.clock.rawCurrentTimeUs(context.currentTime),
      anchorContextTime: snapshot.anchorContextTime,
      anchorChartUs: snapshot.anchorChartUs,
      rate: snapshot.rate,
      loopRange: snapshot.loopRange,
    };
  }

  private handleMusicEnded(): void {
    if (!this.clock.isPlaying()) return;
    this.clock.pauseAt(this.durationUs());
    this.playbackRequested = false;
    this.hitSoundScheduler.stop();
    this.metronomeScheduler.stop();
    for (const listener of this.endListeners) listener();
  }

  private stopPlayback(resetCursor = true): void {
    this.playbackRequested = false;
    this.suspendPlayback(resetCursor);
  }

  private suspendPlayback(resetCursor: boolean): number {
    const positionUs = this.clock.isPlaying()
      ? this.currentTimeUs()
      : this.clock.snapshot().pausedAtUs;
    ++this.playbackGeneration;
    this.clock.pauseAt(positionUs);
    this.musicSource.stop();
    this.hitSoundScheduler.stop();
    this.metronomeScheduler.stop();
    if (resetCursor) this.hitSoundScheduler.resetCursor(positionUs);
    return positionUs;
  }
}

export const audioTransport = new AudioTransport();
