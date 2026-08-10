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

export const FLICK_WINDOWS_US = {
  exactPlus: 50_000,
  exact: 100_000,
  near: 200_000,
  movementHistory: 50_000,
} as const;

export function tickIntervalUs(bpmMicro: number): number {
  if (!Number.isSafeInteger(bpmMicro) || bpmMicro <= 0) {
    throw new Error("BPM fixed-point value must be a positive safe integer");
  }
  const numerator = bpmMicro < 249_990_000
    ? 30_000_000_000_000
    : 60_000_000_000_000;
  return Math.round(numerator / bpmMicro);
}

function intervalSamples(
  noteId: string,
  startUs: number,
  durationUs: number,
  intervalUs: number,
  includeHead: boolean,
  segmentId?: string,
): JudgementSample[] {
  const samples: JudgementSample[] = [];
  if (includeHead) samples.push({ timeUs: startUs, kind: "head", noteId, segmentId });
  let elapsedUs = 0;
  while (elapsedUs + intervalUs <= durationUs) {
    elapsedUs += intervalUs;
    samples.push({
      timeUs: startUs + elapsedUs,
      kind: elapsedUs === durationUs ? "tail" : "tick",
      noteId,
      segmentId,
    });
  }
  if (durationUs - elapsedUs >= 2_000) {
    samples.push({ timeUs: startUs + durationUs, kind: "tail", noteId, segmentId });
  }
  return samples;
}

export function holdSamples(note: HoldNote, timing: TimingMap): JudgementSample[] {
  return intervalSamples(
    note.id,
    note.timeUs,
    note.durationUs,
    tickIntervalUs(timing.bpmMicroAt(note.timeUs)),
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
    tickIntervalUs(timing.bpmMicroAt(segment.startUs)),
    false,
    segment.id,
  );
}

export function noteSamples(note: NoteV1, chart: ChartV1): JudgementSample[] {
  const timing = new TimingMap(chart);
  if (note.type === "tap" || note.type === "flick") {
    return [{ timeUs: note.timeUs, kind: "head", noteId: note.id }];
  }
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
