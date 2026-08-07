import { rational, rationalToNumber } from "./rational";
import type { BaseTiming, ChartV1, Rational, TempoEvent } from "./types";

const MINUTE_US_TIMES_BPM_SCALE = 60_000_000_000_000;
const MUSICAL_DENOMINATORS = [1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 24, 32, 48, 64, 96, 192];
const BEAT_DISPLAY_TOLERANCE = 0.001;

export const MICROSECONDS_PER_MILLISECOND = 1_000;

export function microsecondsToMilliseconds(timeUs: number): number {
  if (!Number.isFinite(timeUs)) return 0;
  const rounded = Math.round(timeUs / MICROSECONDS_PER_MILLISECOND);
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function millisecondsToMicroseconds(milliseconds: number): number {
  if (!Number.isFinite(milliseconds)) return 0;
  return Math.round(milliseconds * MICROSECONDS_PER_MILLISECOND);
}

export function formatMilliseconds(timeUs: number): string {
  return `${microsecondsToMilliseconds(timeUs)} ms`;
}

export function parseBeatCount(input: string): Rational {
  const value = input.trim();
  const fraction = value.match(/^(\d+)\s*\/\s*(\d+)$/);
  if (fraction) {
    const numerator = Number(fraction[1]);
    const denominator = Number(fraction[2]);
    if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator)
      || numerator <= 0 || denominator <= 0) {
      throw new Error("Beat count must be a positive fraction");
    }
    return rational(numerator, denominator);
  }

  const decimal = value.match(/^(\d+)(?:\.(\d*))?$|^\.(\d+)$/);
  if (!decimal) throw new Error("Beat count must be a positive number or fraction");
  const integerPart = decimal[1] ?? "0";
  const fractionalPart = decimal[2] ?? decimal[3] ?? "";
  if (fractionalPart.length > 9) {
    throw new Error("Beat count supports at most 9 decimal places");
  }
  const denominator = 10 ** fractionalPart.length;
  const numerator = Number(`${integerPart}${fractionalPart}`);
  if (!Number.isSafeInteger(numerator) || numerator <= 0) {
    throw new Error("Beat count must be positive");
  }
  return rational(numerator, denominator);
}

export function formatBeatCount(beatCount: number): string {
  if (!Number.isFinite(beatCount) || beatCount <= 0) return "0";
  let bestNumerator = 0;
  let bestDenominator = 1;
  let bestError = Number.POSITIVE_INFINITY;
  for (const denominator of MUSICAL_DENOMINATORS) {
    const numerator = Math.round(beatCount * denominator);
    if (numerator <= 0) continue;
    const error = Math.abs(beatCount - numerator / denominator);
    if (error < bestError) {
      bestNumerator = numerator;
      bestDenominator = denominator;
      bestError = error;
    }
  }
  if (bestError <= BEAT_DISPLAY_TOLERANCE) {
    const normalized = rational(bestNumerator, bestDenominator);
    return normalized.denominator === 1
      ? String(normalized.numerator)
      : `${normalized.numerator}/${normalized.denominator}`;
  }
  return String(Number(beatCount.toFixed(6)));
}

export function formatBeatPosition(beatCount: number): string {
  if (!Number.isFinite(beatCount)) return "0";
  const rounded = Math.round(beatCount);
  return Math.abs(beatCount - rounded) <= BEAT_DISPLAY_TOLERANCE
    ? String(rounded)
    : beatCount.toFixed(3);
}

export interface GridLine {
  timeUs: number;
  beat: number;
  major: boolean;
}

function sortedTempoEvents(chart: ChartV1): TempoEvent[] {
  return chart.events
    .filter((event): event is TempoEvent => event.type === "tempo")
    .slice()
    .sort((a, b) => a.timeUs - b.timeUs);
}

export class TimingMap {
  readonly base: BaseTiming;
  readonly tempoEvents: TempoEvent[];

  constructor(chart: ChartV1) {
    this.base = chart.baseTiming;
    this.tempoEvents = sortedTempoEvents(chart);
  }

  bpmMicroAt(timeUs: number): number {
    let bpm = this.base.bpmMicro;
    for (const event of this.tempoEvents) {
      if (event.timeUs > timeUs) break;
      bpm = event.bpmMicro;
    }
    return bpm;
  }

  barBeatsAt(timeUs: number): Rational {
    let beats = this.base.beats;
    for (const event of this.tempoEvents) {
      if (event.timeUs > timeUs) break;
      beats = event.beats;
    }
    return beats;
  }

  private integrateForward(startUs: number, endUs: number): number {
    if (endUs <= startUs) return 0;
    let cursor = startUs;
    let bpmMicro = this.bpmMicroAt(startUs);
    let beats = 0;
    for (const event of this.tempoEvents) {
      if (event.timeUs <= startUs) continue;
      if (event.timeUs >= endUs) break;
      beats += ((event.timeUs - cursor) * bpmMicro) / MINUTE_US_TIMES_BPM_SCALE;
      cursor = event.timeUs;
      bpmMicro = event.bpmMicro;
    }
    beats += ((endUs - cursor) * bpmMicro) / MINUTE_US_TIMES_BPM_SCALE;
    return beats;
  }

  beatAt(timeUs: number): number {
    if (timeUs >= this.base.offsetUs) {
      return this.integrateForward(this.base.offsetUs, timeUs);
    }
    return -this.integrateForward(timeUs, this.base.offsetUs);
  }

  timeAtBeat(targetBeat: number): number {
    if (targetBeat === 0) return this.base.offsetUs;
    let low = this.base.offsetUs;
    let high = this.base.offsetUs;
    let step = 60_000_000;

    if (targetBeat > 0) {
      while (this.beatAt(high) < targetBeat) {
        high += step;
        step *= 2;
      }
    } else {
      while (this.beatAt(low) > targetBeat) {
        low -= step;
        step *= 2;
      }
    }

    for (let index = 0; index < 64; index += 1) {
      const mid = Math.floor((low + high) / 2);
      if (this.beatAt(mid) < targetBeat) low = mid + 1;
      else high = mid;
    }
    return Math.round((low + high) / 2);
  }

  durationUsForBeats(startUs: number, beatCount: number | Rational): number {
    const beats = typeof beatCount === "number" ? beatCount : rationalToNumber(beatCount);
    if (!Number.isFinite(beats) || beats <= 0) {
      throw new Error("Beat duration must be positive");
    }
    const endBeat = this.beatAt(startUs) + beats;
    return Math.max(1, this.timeAtBeat(endBeat) - Math.round(startUs));
  }

  beatsBetween(startUs: number, endUs: number): number {
    return this.beatAt(endUs) - this.beatAt(startUs);
  }

  snapTimeUs(timeUs: number, subdivisionsPerBeat: number): number {
    if (!Number.isInteger(subdivisionsPerBeat) || subdivisionsPerBeat <= 0) {
      throw new Error("Subdivision must be a positive integer");
    }
    const snappedBeat = Math.round(this.beatAt(timeUs) * subdivisionsPerBeat)
      / subdivisionsPerBeat;
    return this.timeAtBeat(snappedBeat);
  }

  adjacentGridTimeUs(
    timeUs: number,
    subdivisionsPerBeat: number,
    direction: -1 | 1,
    steps = 1,
  ): number {
    if (!Number.isInteger(subdivisionsPerBeat) || subdivisionsPerBeat <= 0) {
      throw new Error("Subdivision must be a positive integer");
    }
    if (!Number.isInteger(steps) || steps <= 0) throw new Error("Grid steps must be positive");
    const scaledBeat = this.beatAt(timeUs) * subdivisionsPerBeat;
    const nearestTick = Math.round(scaledBeat);
    const normalizedTick = Math.abs(scaledBeat - nearestTick) < 1e-6
      ? nearestTick
      : scaledBeat;
    let targetTick = direction > 0
      ? Math.floor(normalizedTick) + steps
      : Math.ceil(normalizedTick) - steps;
    let targetTimeUs = this.timeAtBeat(targetTick / subdivisionsPerBeat);
    const roundedSource = Math.round(timeUs);
    while ((direction > 0 && targetTimeUs <= roundedSource)
      || (direction < 0 && targetTimeUs >= roundedSource)) {
      targetTick += direction;
      targetTimeUs = this.timeAtBeat(targetTick / subdivisionsPerBeat);
    }
    return targetTimeUs;
  }

  gridLines(startUs: number, endUs: number, subdivisionsPerBeat: number): GridLine[] {
    if (endUs <= startUs) return [];
    const first = Math.ceil(this.beatAt(startUs) * subdivisionsPerBeat);
    const last = Math.floor(this.beatAt(endUs) * subdivisionsPerBeat);
    const lines: GridLine[] = [];
    for (let tick = first; tick <= last; tick += 1) {
      const beat = tick / subdivisionsPerBeat;
      const timeUs = this.timeAtBeat(beat);
      const barBeats = rationalToNumber(this.barBeatsAt(timeUs));
      const barPosition = beat / barBeats;
      lines.push({
        timeUs,
        beat,
        major: Number.isFinite(barPosition)
          && Math.abs(barPosition - Math.round(barPosition)) < 1e-6,
      });
    }
    return lines;
  }
}

export function bpmMicroToNumber(bpmMicro: number): number {
  return bpmMicro / 1_000_000;
}

export function bpmNumberToMicro(bpm: number): number {
  if (!Number.isFinite(bpm) || bpm <= 0) throw new Error("BPM must be positive");
  return Math.round(bpm * 1_000_000);
}
