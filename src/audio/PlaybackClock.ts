import type { LoopRange } from "../core/timeline";

export const MIN_CHART_TIME_US = -5_000_000;
export const MIN_LOOP_DURATION_US = 10_000;

export interface PlaybackClockSnapshot {
  anchorContextTime: number;
  anchorChartUs: number;
  pausedAtUs: number;
  rate: number;
  loopRange?: LoopRange;
  playing: boolean;
}

export function loopedChartTime(rawTimeUs: number, loopRange?: LoopRange): number {
  if (!loopRange || rawTimeUs < loopRange.endUs) return rawTimeUs;
  const durationUs = loopRange.endUs - loopRange.startUs;
  const remainder = ((rawTimeUs - loopRange.startUs) % durationUs + durationUs) % durationUs;
  return loopRange.startUs + remainder;
}

export function normalizePlaybackStart(timeUs: number, loopRange?: LoopRange): number {
  if (!loopRange || timeUs < loopRange.endUs) return timeUs;
  return loopedChartTime(timeUs, loopRange);
}

export function normalizeTransportLoopRange(
  range: LoopRange | undefined,
  audioDurationUs?: number,
): LoopRange | undefined {
  if (!range || !Number.isFinite(range.startUs) || !Number.isFinite(range.endUs)) {
    return undefined;
  }
  const hasAudio = audioDurationUs !== undefined;
  const lower = hasAudio ? 0 : MIN_CHART_TIME_US;
  const upper = hasAudio ? audioDurationUs : Number.MAX_SAFE_INTEGER;
  const startUs = Math.max(lower, Math.min(Math.round(range.startUs), Math.round(range.endUs)));
  const endUs = Math.min(upper, Math.max(Math.round(range.startUs), Math.round(range.endUs)));
  return endUs - startUs >= MIN_LOOP_DURATION_US ? { startUs, endUs } : undefined;
}

export class PlaybackClock {
  private anchorContextTime = 0;
  private anchorChartUs = 0;
  private pausedAtUs = 0;
  private rate = 1;
  private loopRange?: LoopRange;
  private playing = false;

  snapshot(): PlaybackClockSnapshot {
    return {
      anchorContextTime: this.anchorContextTime,
      anchorChartUs: this.anchorChartUs,
      pausedAtUs: this.pausedAtUs,
      rate: this.rate,
      loopRange: this.loopRange,
      playing: this.playing,
    };
  }

  isPlaying(): boolean {
    return this.playing;
  }

  playbackRate(): number {
    return this.rate;
  }

  currentLoopRange(): LoopRange | undefined {
    return this.loopRange;
  }

  rawCurrentTimeUs(contextTime: number): number {
    if (!this.playing) return this.pausedAtUs;
    const elapsedUs = (contextTime - this.anchorContextTime) * 1_000_000 * this.rate;
    return this.anchorChartUs + elapsedUs;
  }

  currentTimeUs(contextTime: number, audioDurationUs?: number): number {
    const currentUs = loopedChartTime(this.rawCurrentTimeUs(contextTime), this.loopRange);
    return audioDurationUs !== undefined && !this.loopRange
      ? Math.min(audioDurationUs, currentUs)
      : currentUs;
  }

  start(contextTime: number, fromUs: number): void {
    this.anchorContextTime = contextTime;
    this.anchorChartUs = normalizePlaybackStart(fromUs, this.loopRange);
    this.pausedAtUs = this.anchorChartUs;
    this.playing = true;
  }

  pauseAt(positionUs: number): void {
    this.pausedAtUs = positionUs;
    this.playing = false;
  }

  reset(positionUs = 0): void {
    this.anchorContextTime = 0;
    this.anchorChartUs = positionUs;
    this.pausedAtUs = positionUs;
    this.playing = false;
  }

  setPausedPosition(positionUs: number): void {
    this.pausedAtUs = positionUs;
    this.anchorChartUs = positionUs;
  }

  setPlaybackRate(rate: number): void {
    this.rate = rate;
  }

  setLoopRange(loopRange?: LoopRange): void {
    this.loopRange = loopRange;
  }
}
