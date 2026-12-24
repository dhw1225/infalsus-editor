import { noteSamples } from "./sampling";
import { TimingMap } from "./timing";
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
  const timing = new TimingMap(chart);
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
    for (const sample of noteSamples(note, chart, timing)) {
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
  private index: HitSoundEventIndex;

  constructor(events: readonly HitSoundEvent[] = []) {
    this.index = new HitSoundEventIndex(events);
  }

  replace(events: readonly HitSoundEvent[], positionUs: number): void {
    this.index = new HitSoundEventIndex(events);
    this.reset(positionUs);
  }

  reset(positionUs: number): void {
    this.nextIndex = this.index.lowerBound(positionUs);
  }

  takeThrough(horizonUs: number): HitSoundEvent[] {
    const start = this.nextIndex;
    while (
      this.nextIndex < this.index.events.length
      && this.index.events[this.nextIndex].timeUs <= horizonUs
    ) {
      this.nextIndex += 1;
    }
    return this.index.events.slice(start, this.nextIndex);
  }

  activeAt(positionUs: number): HitSoundEvent[] {
    return this.index.activeAt(positionUs);
  }

  startingBetween(startUs: number, endUs: number): readonly HitSoundEvent[] {
    return this.index.startingBetween(startUs, endUs);
  }

  allEvents(): readonly HitSoundEvent[] {
    return this.index.events;
  }
}

interface PersistentIntervalNode {
  event: HitSoundEvent;
  startUs: number;
  endUs: number;
  maxEndUs: number;
  left?: PersistentIntervalNode;
  right?: PersistentIntervalNode;
}

export class HitSoundEventIndex {
  readonly events: readonly HitSoundEvent[];
  private readonly persistentRoot?: PersistentIntervalNode;

  constructor(events: readonly HitSoundEvent[]) {
    this.events = [...events].sort(
      (left, right) => left.timeUs - right.timeUs || left.id.localeCompare(right.id),
    );
    const persistent = this.events.filter(
      (event): event is HitSoundEvent & { endTimeUs: number } => event.endTimeUs !== undefined,
    );
    this.persistentRoot = buildPersistentIntervalTree(persistent, 0, persistent.length);
  }

  lowerBound(timeUs: number): number {
    let low = 0;
    let high = this.events.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (this.events[middle].timeUs < timeUs) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  startingBetween(startUs: number, endUs: number): readonly HitSoundEvent[] {
    if (endUs < startUs) return [];
    const start = this.lowerBound(startUs);
    let low = start;
    let high = this.events.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (this.events[middle].timeUs <= endUs) low = middle + 1;
      else high = middle;
    }
    return this.events.slice(start, low);
  }

  activeAt(positionUs: number): HitSoundEvent[] {
    const result: HitSoundEvent[] = [];
    queryPersistentIntervals(this.persistentRoot, positionUs, result);
    return result;
  }
}

function buildPersistentIntervalTree(
  events: readonly (HitSoundEvent & { endTimeUs: number })[],
  start: number,
  end: number,
): PersistentIntervalNode | undefined {
  if (start >= end) return undefined;
  const middle = Math.floor((start + end) / 2);
  const event = events[middle];
  const left = buildPersistentIntervalTree(events, start, middle);
  const right = buildPersistentIntervalTree(events, middle + 1, end);
  return {
    event,
    startUs: event.timeUs,
    endUs: event.endTimeUs,
    maxEndUs: Math.max(event.endTimeUs, left?.maxEndUs ?? -Infinity, right?.maxEndUs ?? -Infinity),
    left,
    right,
  };
}

function queryPersistentIntervals(
  node: PersistentIntervalNode | undefined,
  positionUs: number,
  result: HitSoundEvent[],
): void {
  if (!node || node.maxEndUs <= positionUs) return;
  queryPersistentIntervals(node.left, positionUs, result);
  if (node.startUs < positionUs && node.endUs > positionUs) result.push(node.event);
  if (node.startUs < positionUs) queryPersistentIntervals(node.right, positionUs, result);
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
