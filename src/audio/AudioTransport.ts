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
    return this.clock.isPlaying();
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

  async play(fromUs = this.clock.snapshot().pausedAtUs): Promise<void> {
    ++this.loadGeneration;
    const generation = ++this.playbackGeneration;
    const context = await this.musicSource.resume();
    if (generation !== this.playbackGeneration) return;

    await this.hitSoundScheduler.prepare();
    if (generation !== this.playbackGeneration) return;

    this.musicSource.stop();
    this.hitSoundScheduler.stop();
    this.metronomeScheduler.stop();
    const startUs = normalizePlaybackStart(
      this.clampPosition(fromUs),
      this.clock.currentLoopRange(),
    );
    this.clock.start(context.currentTime, startUs);

    if (this.musicSource.hasAudio() && startUs >= this.durationUs()) {
      this.clock.pauseAt(this.durationUs());
      return;
    }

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
    if (!this.clock.isPlaying()) {
      ++this.playbackGeneration;
      this.musicSource.stop();
      this.hitSoundScheduler.stop();
      this.metronomeScheduler.stop();
      return this.clock.snapshot().pausedAtUs;
    }
    const positionUs = this.currentTimeUs();
    this.clock.pauseAt(positionUs);
    this.stopPlayback(false);
    return positionUs;
  }

  seek(timeUs: number): number {
    const wasPlaying = this.clock.isPlaying();
    this.pause();
    const positionUs = this.clampPosition(timeUs);
    this.clock.setPausedPosition(positionUs);
    this.hitSoundScheduler.resetCursor(positionUs);
    if (wasPlaying) void this.play(positionUs);
    return positionUs;
  }

  setPlaybackRate(rate: number): void {
    const normalized = normalizePlaybackRate(rate);
    if (normalized === undefined || normalized === this.clock.playbackRate()) return;
    const wasPlaying = this.clock.isPlaying();
    const positionUs = this.pause();
    this.clock.setPlaybackRate(normalized);
    if (wasPlaying) void this.play(positionUs);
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
    const wasPlaying = this.clock.isPlaying();
    const positionUs = this.currentTimeUs();
    if (wasPlaying) this.pause();
    this.clock.setLoopRange(nextRange);
    const normalizedPositionUs = normalizePlaybackStart(this.clampPosition(positionUs), nextRange);
    this.clock.setPausedPosition(normalizedPositionUs);
    this.hitSoundScheduler.resetCursor(normalizedPositionUs);
    if (wasPlaying) void this.play(normalizedPositionUs);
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
    this.hitSoundScheduler.stop();
    this.metronomeScheduler.stop();
    for (const listener of this.endListeners) listener();
  }

  private stopPlayback(resetCursor = true): void {
    ++this.playbackGeneration;
    const pausedAtUs = this.clock.snapshot().pausedAtUs;
    this.clock.pauseAt(pausedAtUs);
    this.musicSource.stop();
    this.hitSoundScheduler.stop();
    this.metronomeScheduler.stop();
    if (resetCursor) this.hitSoundScheduler.resetCursor(pausedAtUs);
  }
}

export const audioTransport = new AudioTransport();
