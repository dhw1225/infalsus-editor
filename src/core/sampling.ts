import { TimingMap } from "./timing";
import { isSkyAreaNote, type ChartV1, type SkyAreaSegment, type HoldNote, type NoteV1 } from "./types";

export type SampleKind = "head" | "tick" | "tail";

export interface JudgementSample {
  timeUs: number;
  kind: SampleKind;
  noteId: string;
  segmentId?: string;
}

export const GROUND_WINDOWS_US = {
  exactPlus: 25_000,
  exact: 50_000,
  near: 100_000,
} as const;

/** Both Field and Flick use the SKY timing domain. Motion history is
 * independent of judgement windows and applies only to a sweep. */
export const SKY_WINDOWS_US = {
  exactPlus: 50_000,
  exact: 100_000,
  near: 200_000,
} as const;

export const FLICK_WINDOWS_US = {
  ...SKY_WINDOWS_US,
  movementHistory: 50_000,
} as const;

export function tickIntervalUs(bpmMicro: number): number {
  if (!Number.isSafeInteger(bpmMicro) || bpmMicro <= 0) {
    throw new Error("BPM fixed-point value must be a positive safe integer");
  }
  return Math.round(intervalNumerator(bpmMicro) / bpmMicro);
}

function intervalNumerator(bpmMicro: number): number {
  return bpmMicro < 249_990_000 ? 30_000_000_000_000 : 60_000_000_000_000;
}

const MAX_SUSTAIN_SAMPLES = 500_000;
export interface SustainSample {
  timeUs: number;
  /** Last real scoring sample, including a tick within 2 ms of the end. */
  terminal: boolean;
}

interface SustainPlan {
  /** Offset of the actual last sample in the original note, including one
   * outside the requested practice interval. Zero for a head-only Hold. */
  lastOffsetUs: number;
  times: SustainSample[];
}

// Compare exact cumulative intervals with the raw tail before quantizing a timestamp.
// For a small practice slice jump to its first tick, even in an unusually long Hold.
export function sustainPlan(start: number, end: number, bpmMicro: number, range: { startUs: number; endUs: number }): SustainPlan {
  if (![start, end, bpmMicro, range.startUs, range.endUs].every(Number.isSafeInteger)) {
    throw new Error("采样时间及 BPM 必须为安全整数。");
  }
  if (bpmMicro <= 0 || end <= start) throw new Error("持续音符时长或 BPM 无效。");
  const duration = BigInt(end) - BigInt(start);
  const num = BigInt(intervalNumerator(bpmMicro));
  const den = BigInt(bpmMicro);
  if (num < den) throw new Error("采样间隔不足 1 微秒，无法试玩。");
  const count = duration * den / num;
  const first = (BigInt(range.startUs) - BigInt(start)) * den / num;
  const last = (BigInt(range.endUs) - BigInt(start)) * den / num + 1n;
  const times: SustainSample[] = [];
  const needsTail = duration * den - count * num >= 2_000n * den;
  const stop = count < last ? count : last;
  for (let n = first > 1n ? first : 1n; n <= stop; n++) {
    const at = Number(BigInt(start) + (n * num + den / 2n) / den);
    if (at >= range.startUs && at < range.endUs) times.push({ timeUs: at, terminal: !needsTail && n === count });
    if (times.length > MAX_SUSTAIN_SAMPLES) throw new Error("采样点过多，请缩短练习区间或检查 BPM。");
  }
  if (needsTail && end >= range.startUs && end < range.endUs) {
    times.push({ timeUs: end, terminal: true });
  }
  return { times, lastOffsetUs: Number(needsTail ? duration : (count * num + den / 2n) / den) };
}

export function sustainTimes(start: number, end: number, bpmMicro: number, range: { startUs: number; endUs: number }): SustainSample[] {
  return sustainPlan(start, end, bpmMicro, range).times;
}

function intervalSamples(
  noteId: string,
  startUs: number,
  durationUs: number,
  bpmMicro: number,
  includeHead: boolean,
  segmentId?: string,
): JudgementSample[] {
  const samples: JudgementSample[] = [];
  if (includeHead) samples.push({ timeUs: startUs, kind: "head", noteId, segmentId });
  if (durationUs <= 0) return samples;
  const end = startUs + durationUs;
  for (const { timeUs } of sustainTimes(startUs, end, bpmMicro, { startUs, endUs: end + 1 })) {
    samples.push({ timeUs, kind: timeUs === end ? "tail" : "tick", noteId, segmentId });
  }
  return samples;
}

export function holdSamples(note: HoldNote, timing: TimingMap): JudgementSample[] {
  return intervalSamples(
    note.id,
    note.timeUs,
    note.durationUs,
    timing.bpmMicroAt(note.timeUs),
    true,
  );
}

export function skyAreaSegmentSamples(
  noteId: string,
  segment: SkyAreaSegment,
  timing: TimingMap,
): JudgementSample[] {
  return intervalSamples(
    noteId,
    segment.startUs,
    segment.endUs - segment.startUs,
    timing.bpmMicroAt(segment.startUs),
    false,
    segment.id,
  );
}

export function noteSamples(note: NoteV1, chart: ChartV1, map?: TimingMap): JudgementSample[] {
  if (note.type === "tap" || note.type === "flick") {
    return [{ timeUs: note.timeUs, kind: "head", noteId: note.id }];
  }
  const timing = map ?? new TimingMap(chart);
  if (note.type === "hold") return holdSamples(note, timing);
  if (!isSkyAreaNote(note)) return [];

  const byTime = new Map<number, JudgementSample>();
  for (const segment of note.segments) {
    for (const sample of skyAreaSegmentSamples(note.id, segment, timing)) {
      const existing = byTime.get(sample.timeUs);
      if (!existing || sample.kind === "tail") byTime.set(sample.timeUs, sample);
    }
  }
  return [...byTime.values()].sort((a, b) => a.timeUs - b.timeUs);
}
