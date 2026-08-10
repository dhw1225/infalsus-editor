import { noteSamples } from "./sampling";
import { isSkyAreaNote, type ChartV1, type SkyAreaSegment, type NoteV1 } from "./types";

export type HitSoundKind = "floor" | "side" | "flick" | "sky" | "tick" | "hold" | "sky-area";

export interface HitSoundEvent {
  id: string;
  timeUs: number;
  kind: HitSoundKind;
  noteId: string;
  segmentId?: string;
  /** Set for a persistent Hold/SkyArea sound. */
  endTimeUs?: number;
}

type HitSoundEventInput = Omit<HitSoundEvent, "id">;

function groundHitSoundKind(note: NoteV1): "floor" | "side" {
  if (note.type !== "tap" && note.type !== "hold") return "floor";
  return note.laneStart === 0 || note.laneStart + note.laneSpan >= 6 ? "side" : "floor";
}

export function chartHitSoundEvents(chart: ChartV1): HitSoundEvent[] {
  const events: HitSoundEvent[] = [];
  const seen = new Set<string>();

  const addEvent = (event: HitSoundEventInput): void => {
    const id = [
      event.noteId,
      event.segmentId ?? "",
      event.kind,
      event.timeUs,
      event.endTimeUs ?? "",
    ].join(":");
    if (seen.has(id)) return;
    seen.add(id);
    events.push({ ...event, id });
  };

  for (const note of chart.notes) {
    for (const sample of noteSamples(note, chart)) {
      const kind: HitSoundKind = sample.kind === "head"
        ? note.type === "flick" ? "flick" : groundHitSoundKind(note)
        : "tick";
      addEvent({
        timeUs: sample.timeUs,
        kind,
        noteId: sample.noteId,
        segmentId: sample.segmentId,
      });
    }

    if (note.type === "hold") {
      addEvent({
        timeUs: note.timeUs,
        endTimeUs: note.timeUs + Math.max(1, Math.round(note.durationUs)),
        kind: "hold",
        noteId: note.id,
      });
    } else if (isSkyAreaNote(note) && note.segments.length > 0) {
      const segments = [...note.segments].sort((left, right) => left.startUs - right.startUs);
      const first = segments[0];
      addEvent({
        timeUs: first.startUs,
        kind: "sky",
        noteId: note.id,
      });
      addPersistentFieldEvents(note.id, segments, addEvent);
    }
  }

  return events.sort((left, right) => left.timeUs - right.timeUs || left.id.localeCompare(right.id));
}

function addPersistentFieldEvents(
  noteId: string,
  segments: SkyAreaSegment[],
  addEvent: (event: HitSoundEventInput) => void,
): void {
  let startUs = segments[0]?.startUs;
  let endUs = segments[0]?.endUs;
  if (startUs === undefined || endUs === undefined) return;

  for (const segment of segments.slice(1)) {
    if (segment.startUs <= endUs) {
      endUs = Math.max(endUs, segment.endUs);
      continue;
    }
    addEvent({ timeUs: startUs, endTimeUs: endUs, kind: "sky-area", noteId });
    startUs = segment.startUs;
    endUs = segment.endUs;
  }
  addEvent({ timeUs: startUs, endTimeUs: endUs, kind: "sky-area", noteId });
}

export class HitSoundScheduleCursor {
  private nextIndex = 0;

  constructor(private events: readonly HitSoundEvent[] = []) {}

  replace(events: readonly HitSoundEvent[], positionUs: number): void {
    this.events = events;
    this.reset(positionUs);
  }

  reset(positionUs: number): void {
    let low = 0;
    let high = this.events.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (this.events[middle].timeUs < positionUs) low = middle + 1;
      else high = middle;
    }
    this.nextIndex = low;
  }

  takeThrough(horizonUs: number): HitSoundEvent[] {
    const start = this.nextIndex;
    while (
      this.nextIndex < this.events.length
      && this.events[this.nextIndex].timeUs <= horizonUs
    ) {
      this.nextIndex += 1;
    }
    return this.events.slice(start, this.nextIndex);
  }

  activeAt(positionUs: number): HitSoundEvent[] {
    return this.events.filter((event) => (
      event.endTimeUs !== undefined
      && event.timeUs < positionUs
      && event.endTimeUs > positionUs
    ));
  }
}

export function hitSoundContextTime(
  eventTimeUs: number,
  anchorChartUs: number,
  anchorContextTime: number,
  playbackRate: number,
): number {
  if (!Number.isFinite(playbackRate) || playbackRate <= 0) {
    throw new Error("Playback rate must be positive");
  }
  return anchorContextTime + (eventTimeUs - anchorChartUs) / 1_000_000 / playbackRate;
}
