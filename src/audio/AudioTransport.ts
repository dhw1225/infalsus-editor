import {
  HitSoundScheduleCursor,
  hitSoundContextTime,
  type HitSoundEvent,
  type HitSoundKind,
} from "../core/hitSounds";
import { normalizePlaybackRate } from "../core/editorControls";
import { HIT_SOUND_GAIN_BY_KIND, loadHitSoundBuffer } from "./hitSoundAssets";
import { DEFAULT_HIT_SOUND_VOLUME, normalizeHitSoundVolume } from "./hitSoundPreferences";

export interface AudioLoadResult {
  name: string;
  durationUs: number;
  waveform: number[];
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
      waveform: await downsampleWaveform(this.buffer, 1_200),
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
    const elapsedUs = (this.context.currentTime - this.anchorContextTime) * 1_000_000 * this.rate;
    const currentUs = this.anchorChartUs + elapsedUs;
    return this.buffer ? Math.min(this.durationUs(), currentUs) : currentUs;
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
    this.anchorChartUs = this.clampPosition(fromUs);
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

  private scheduleHitSoundWindow(): void {
    if (!this.playing || !this.context) return;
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

  private scheduleHitSound(event: HitSoundEvent, when: number): void {
    if (this.scheduledHitSoundEvents.has(event.id)) return;
    const context = this.getContext();
    const buffer = this.hitSoundBuffers.get(event.kind);
    if (!buffer) return;
    const startWhen = Math.max(context.currentTime, when);
    const endWhen = event.endTimeUs === undefined
      ? undefined
      : hitSoundContextTime(
        event.endTimeUs,
        this.anchorChartUs,
        this.anchorContextTime,
        this.rate,
      );
    if (endWhen !== undefined && endWhen <= startWhen) return;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = event.endTimeUs !== undefined;
    source.connect(this.hitSoundKindGains.get(event.kind) ?? this.hitSoundGain!);
    source.onended = () => {
      this.scheduledHitSounds.delete(source);
      source.disconnect();
    };
    this.scheduledHitSounds.add(source);
    this.scheduledHitSoundEvents.add(event.id);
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

function downsampleWaveformSync(buffer: AudioBuffer, bins: number): number[] {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index));
  const blockSize = Math.max(1, Math.floor(buffer.length / bins));
  const result: number[] = [];
  for (let bin = 0; bin < bins; bin += 1) {
    const start = bin * blockSize;
    const end = Math.min(buffer.length, start + blockSize);
    let peak = 0;
    for (let sample = start; sample < end; sample += 1) {
      for (const channel of channels) peak = Math.max(peak, Math.abs(channel[sample] ?? 0));
    }
    result.push(peak);
  }
  return result;
}

async function downsampleWaveform(buffer: AudioBuffer, bins: number): Promise<number[]> {
  if (typeof Worker === "undefined") return downsampleWaveformSync(buffer, bins);
  const channels = Array.from(
    { length: buffer.numberOfChannels },
    (_, index) => buffer.getChannelData(index).slice(),
  );
  const transfer = channels.map((channel) => channel.buffer);
  const worker = new Worker(new URL("../workers/waveform.worker.ts", import.meta.url), { type: "module" });
  return new Promise<number[]>((resolve) => {
    worker.onmessage = (event: MessageEvent<Float32Array>) => {
      resolve(Array.from(event.data));
      worker.terminate();
    };
    worker.onerror = () => {
      resolve(downsampleWaveformSync(buffer, bins));
      worker.terminate();
    };
    worker.postMessage({ channels, bins }, transfer);
  });
}

export const audioTransport = new AudioTransport();
