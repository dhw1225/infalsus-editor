export interface ClockSettings {
  rate: number;
  audioOffsetUs: number;
  inputOffsetUs: number;
  visualOffsetUs: number;
}

type AudioTimeSource = Pick<AudioContext, "currentTime" | "baseLatency"> &
  Partial<Pick<AudioContext, "outputLatency" | "getOutputTimestamp">>;

function latency(value: number | undefined): number {
  return value && Number.isFinite(value) && value > 0 ? Math.min(1, value) : 0;
}

/** Convert legacy epoch-based DOM timestamps without replacing late events with dispatch time. */
export function eventPerformanceMs(stamp: number, now: number, origin: number): number {
  const t = stamp > 1e11 ? stamp - origin : stamp;
  return Number.isFinite(t) && t > 0 && t <= now + 2 ? Math.min(now, t) : now;
}

/** A short affine bridge between two clocks. Re-sample the audio device, never count frames. */
export class OutputClock {
  source: "output" | "latency" | "context" = "context";
  private intercept?: number;
  private lastRead = -Infinity;

  constructor(readonly context: AudioTimeSource) {}

  reset() {
    this.intercept = undefined;
    this.lastRead = -Infinity;
  }

  sync(nowMs = performance.now()): number {
    const ctx = this.context;
    const current = ctx.currentTime;
    let output = current;
    let source: OutputClock["source"] = "context";
    try {
      const timestamp = ctx.getOutputTimestamp?.();
      if (timestamp && timestamp.contextTime !== undefined && timestamp.performanceTime !== undefined) {
        const age = (nowMs - timestamp.performanceTime) / 1000;
        const estimate = timestamp.contextTime + age;
        if (timestamp.contextTime > 0 && timestamp.contextTime <= current && timestamp.performanceTime > 0 &&
          age >= -0.01 && age <= 0.25 &&
          estimate <= current + 0.005 && estimate >= current - 1) {
          source = "output";
          output = Math.min(current, estimate);
        }
      }
    } catch {
      // Some embedded browsers expose the method before an output stream exists.
    }
    // getOutputTimestamp already describes the sample at the output device.
    // Only approximate the two consecutive latency stages when the pair fails.
    if (source !== "output") {
      let lag = latency(ctx.baseLatency);
      try { lag += latency(ctx.outputLatency); } catch { /* Optional device estimate. */ }
      if (lag) {
        output -= lag;
        source = "latency";
      }
    }
    const measured = output - nowMs / 1000;
    // Suppress render-quantum jitter without averaging over device or seek changes.
    if (this.intercept === undefined || this.source !== source ||
      Math.abs(measured - this.intercept) > 0.03 || nowMs - this.lastRead > 500) {
      this.intercept = measured;
    } else {
      const smoothing = Math.min(1, (nowMs - this.lastRead) / 100);
      this.intercept += (measured - this.intercept) * Math.max(0, smoothing);
    }
    this.source = source;
    this.lastRead = nowMs;
    return Math.min(current, nowMs / 1000 + this.intercept);
  }

  eventTime(stamp: number, nowMs = performance.now(), origin = performance.timeOrigin): number {
    if (this.intercept === undefined || nowMs - this.lastRead > 100) this.sync(nowMs);
    return Math.min(this.context.currentTime, eventPerformanceMs(stamp, nowMs, origin) / 1000 + this.intercept!);
  }
}

/** The anchor is a chart timestamp on the output clock. All offsets are device-time microseconds. */
export class ChartClock {
  constructor(
    readonly anchorContext: number,
    readonly anchorUs: number,
    readonly settings: ClockSettings,
  ) {}

  chartAt(seconds: number): number {
    return this.anchorUs + Math.round((seconds - this.anchorContext) * 1_000_000 * this.settings.rate);
  }

  contextAt(timeUs: number): number {
    return this.anchorContext + (timeUs - this.anchorUs) / (1_000_000 * this.settings.rate);
  }

  judgeAt(seconds: number): number {
    // Round the device offset once, in the same units as the compiled
    // assisted events. Preserve exact ties even at fractional rates.
    return this.chartAt(seconds) - Math.round(this.settings.inputOffsetUs * this.settings.rate);
  }

  displayAt(seconds: number): number {
    return this.chartAt(seconds) + Math.round(this.settings.visualOffsetUs * this.settings.rate);
  }

  /** Demo convention: chart time = audible transport time minus audio offset.
   * Keep the judgement/visual clock anchored and schedule the music relative to it. */
  music(durationSeconds: number, untilUs: number, whole = false) {
    const zero = this.contextAt(0) - this.settings.audioOffsetUs / 1_000_000;
    const when = Math.max(this.anchorContext, zero);
    const offset = (when - zero) * this.settings.rate;
    const stop = Math.min(whole ? Infinity : this.contextAt(untilUs), zero + durationSeconds / this.settings.rate);
    if (stop <= when || offset >= durationSeconds) return undefined;
    return { when, offset, stop };
  }
}
