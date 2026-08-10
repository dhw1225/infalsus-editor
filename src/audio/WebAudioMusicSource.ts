import type { LoopRange } from "../core/timeline";

export interface MusicStartOptions {
  chartTimeUs: number;
  playbackRate: number;
  loopRange?: LoopRange;
  onEnded: () => void;
}

export class WebAudioMusicSource {
  private context?: AudioContext;
  private musicGain?: GainNode;
  private buffer?: AudioBuffer;
  private source?: AudioBufferSourceNode;

  getContext(): AudioContext {
    if (!this.context) {
      this.context = new AudioContext({ latencyHint: "interactive" });
      this.musicGain = this.context.createGain();
      this.musicGain.gain.value = 1;
      this.musicGain.connect(this.context.destination);
    }
    return this.context;
  }

  async resume(): Promise<AudioContext> {
    const context = this.getContext();
    await context.resume();
    return context;
  }

  setBuffer(buffer?: AudioBuffer): void {
    this.stop();
    this.buffer = buffer;
  }

  decodedBuffer(): AudioBuffer | undefined {
    return this.buffer;
  }

  hasAudio(): boolean {
    return this.buffer !== undefined;
  }

  durationUs(): number {
    return Math.round((this.buffer?.duration ?? 0) * 1_000_000);
  }

  start(options: MusicStartOptions): void {
    const buffer = this.buffer;
    if (!buffer) return;
    const context = this.getContext();
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = options.playbackRate;
    if (options.loopRange) {
      source.loop = true;
      source.loopStart = options.loopRange.startUs / 1_000_000;
      source.loopEnd = options.loopRange.endUs / 1_000_000;
    }
    source.connect(this.musicGain!);
    source.onended = () => {
      if (this.source !== source) return;
      this.source = undefined;
      source.disconnect();
      options.onEnded();
    };
    this.source = source;
    if (options.chartTimeUs < 0) {
      source.start(
        context.currentTime + (-options.chartTimeUs / 1_000_000 / options.playbackRate),
        0,
      );
    } else {
      source.start(0, options.chartTimeUs / 1_000_000);
    }
  }

  stop(): void {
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
