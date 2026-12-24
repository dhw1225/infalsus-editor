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

  sync(nowMs = performance.now()): number {
    const ctx = this.context;
    const current = ctx.currentTime;
    const lag = latency(ctx.baseLatency) + latency(ctx.outputLatency);
    let output = current - lag;
    let source: OutputClock["source"] = lag ? "latency" : "context";
    try {
      const timestamp = ctx.getOutputTimestamp?.();
      if (timestamp && timestamp.contextTime !== undefined && timestamp.performanceTime !== undefined) {
        const age = (nowMs - timestamp.performanceTime) / 1000;
        const estimate = timestamp.contextTime + age;
        if (timestamp.contextTime > 0 && timestamp.performanceTime > 0 && age >= -0.01 && age <= 0.25 &&
          estimate <= current + 0.005 && estimate >= current - 1) {
          source = "output";
          output = Math.min(current, estimate);
        }
      }
    } catch {
      // Some embedded browsers expose the method before an output stream exists.
    }
    const measured = output - nowMs / 1000;
    // Suppress render-quantum jitter without averaging over device or seek changes.
    if (this.intercept === undefined || Math.abs(measured - this.intercept) > 0.03 || nowMs - this.lastRead > 500) {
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
    return eventPerformanceMs(stamp, nowMs, origin) / 1000 + this.intercept!;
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
    return this.chartAt(seconds - this.settings.inputOffsetUs / 1_000_000);
  }

  displayAt(seconds: number): number {
    return this.chartAt(seconds + this.settings.visualOffsetUs / 1_000_000);
  }

  /** Positive delay makes a given music sample audible later, including after a seek. */
  music(durationSeconds: number, untilUs: number) {
    const zero = this.contextAt(0) + this.settings.audioOffsetUs / 1_000_000;
    const when = Math.max(this.anchorContext, zero);
    const offset = (when - zero) * this.settings.rate;
    const stop = Math.min(this.contextAt(untilUs), zero + durationSeconds / this.settings.rate);
    if (stop <= when || offset >= durationSeconds) return undefined;
    return { when, offset, stop };
  }
}
