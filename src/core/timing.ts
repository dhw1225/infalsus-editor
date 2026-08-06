import type { BaseTiming, ChartV1, TempoEvent } from "./types";

const MINUTE_US_TIMES_BPM_SCALE = 60_000_000_000_000;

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

  meterAt(timeUs: number): { numerator: number; denominator: number } {
    let numerator = this.base.meterNumerator;
    let denominator = this.base.meterDenominator;
    for (const event of this.tempoEvents) {
      if (event.timeUs > timeUs) break;
      numerator = event.meterNumerator;
      denominator = event.meterDenominator;
    }
    return { numerator, denominator };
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

  snapTimeUs(timeUs: number, subdivisionsPerBeat: number): number {
    if (!Number.isInteger(subdivisionsPerBeat) || subdivisionsPerBeat <= 0) {
      throw new Error("Subdivision must be a positive integer");
    }
    const snappedBeat = Math.round(this.beatAt(timeUs) * subdivisionsPerBeat)
      / subdivisionsPerBeat;
    return this.timeAtBeat(snappedBeat);
  }

  gridLines(startUs: number, endUs: number, subdivisionsPerBeat: number): GridLine[] {
    if (endUs <= startUs) return [];
    const first = Math.ceil(this.beatAt(startUs) * subdivisionsPerBeat);
    const last = Math.floor(this.beatAt(endUs) * subdivisionsPerBeat);
    const lines: GridLine[] = [];
    for (let tick = first; tick <= last; tick += 1) {
      const beat = tick / subdivisionsPerBeat;
      const timeUs = this.timeAtBeat(beat);
      const meter = this.meterAt(timeUs);
      const beatInBar = ((Math.round(beat) % meter.numerator) + meter.numerator) % meter.numerator;
      lines.push({
        timeUs,
        beat,
        major: Number.isInteger(beat) && beatInBar === 0,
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

