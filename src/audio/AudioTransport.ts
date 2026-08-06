export interface AudioLoadResult {
  name: string;
  durationUs: number;
  waveform: number[];
}

type EndListener = () => void;

class AudioTransport {
  private context?: AudioContext;
  private buffer?: AudioBuffer;
  private source?: AudioBufferSourceNode;
  private anchorContextTime = 0;
  private anchorChartUs = 0;
  private pausedAtUs = 0;
  private rate = 1;
  private playing = false;
  private endListeners = new Set<EndListener>();

  private getContext(): AudioContext {
    this.context ??= new AudioContext({ latencyHint: "interactive" });
    return this.context;
  }

  async load(file: File): Promise<AudioLoadResult> {
    this.stopSource();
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
    this.playing = false;
    this.stopSource();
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
    return Math.min(this.durationUs() || Number.MAX_SAFE_INTEGER, Math.max(0, this.anchorChartUs + elapsedUs));
  }

  async play(fromUs = this.pausedAtUs): Promise<void> {
    if (!this.buffer) return;
    const context = this.getContext();
    await context.resume();
    this.stopSource();
    this.source = context.createBufferSource();
    this.source.buffer = this.buffer;
    this.source.playbackRate.value = this.rate;
    this.source.connect(context.destination);
    this.anchorContextTime = context.currentTime;
    this.anchorChartUs = Math.min(this.durationUs(), Math.max(0, fromUs));
    this.pausedAtUs = this.anchorChartUs;
    this.playing = true;
    this.source.onended = () => {
      if (!this.playing) return;
      this.playing = false;
      this.pausedAtUs = this.durationUs();
      for (const listener of this.endListeners) listener();
    };
    this.source.start(0, this.anchorChartUs / 1_000_000);
  }

  pause(): number {
    if (!this.playing) return this.pausedAtUs;
    this.pausedAtUs = this.currentTimeUs();
    this.playing = false;
    this.stopSource();
    return this.pausedAtUs;
  }

  seek(timeUs: number): void {
    const wasPlaying = this.playing;
    this.pause();
    this.pausedAtUs = Math.min(this.durationUs() || Number.MAX_SAFE_INTEGER, Math.max(0, timeUs));
    if (wasPlaying) void this.play(this.pausedAtUs);
  }

  setPlaybackRate(rate: number): void {
    if (!Number.isFinite(rate) || rate <= 0) return;
    const wasPlaying = this.playing;
    const position = this.pause();
    this.rate = rate;
    if (wasPlaying) void this.play(position);
  }

  onEnded(listener: EndListener): () => void {
    this.endListeners.add(listener);
    return () => this.endListeners.delete(listener);
  }

  private stopSource(): void {
    if (!this.source) return;
    this.source.onended = null;
    try {
      this.source.stop();
    } catch {
      // An unstarted or already-ended AudioBufferSourceNode may throw.
    }
    this.source.disconnect();
    this.source = undefined;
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
