import type { Draft } from "immer";
import {
  DIFFICULTIES,
  clampedGroundTranslation,
  clampedSkyPointTranslation,
  groundConflictWitnesses,
  isSkyAreaNote,
  noteSkyPoints,
  selectionHorizontalMode,
  translatedSkyPoint,
  translatedSkyCenter,
  type ChartV1,
  type ControlEvent,
  type Difficulty,
  type NoteV1,
  type ProjectBundleV1,
  type SkyAreaNote,
} from "../core";
import type { EditorClipboard } from "./editorState";

export function chartOf(bundle: ProjectBundleV1, difficulty: Difficulty): ChartV1 {
  const chart = bundle.charts[difficulty];
  if (!chart) throw new Error(`工程中不存在 ${difficulty} 难度`);
  return chart;
}

export function firstDifficulty(bundle: ProjectBundleV1): Difficulty | undefined {
  return DIFFICULTIES.find((difficulty) => bundle.charts[difficulty] !== undefined);
}

export function validActiveDifficulty(
  bundle: ProjectBundleV1,
  preferred?: Difficulty,
): Difficulty | undefined {
  return preferred && bundle.charts[preferred] ? preferred : firstDifficulty(bundle);
}

export function sortChartReferences(bundle: Draft<ProjectBundleV1>): void {
  bundle.manifest.charts.sort(
    (left, right) => DIFFICULTIES.indexOf(left.difficulty) - DIFFICULTIES.indexOf(right.difficulty),
  );
}

function objectTimeUs(item: NoteV1 | ControlEvent): number {
  return isSkyAreaNote(item)
    ? (item.segments.length > 0 ? Math.min(...item.segments.map((segment) => segment.startUs)) : 0)
    : item.timeUs;
}

function conflictWitnessKey(witness: readonly string[]): string {
  return [...new Set(witness)].sort().join("\u0000");
}

export function introducesGroundConflict(
  before: readonly NoteV1[],
  after: readonly NoteV1[],
  changedIds: ReadonlySet<string>,
): boolean {
  const beforeWitnesses = new Set(groundConflictWitnesses(before).map(conflictWitnessKey));
  return groundConflictWitnesses(after).some((witness) => witness.some((id) => changedIds.has(id))
    && !beforeWitnesses.has(conflictWitnessKey(witness)));
}

export function cloneClipboardSelection(
  chart: ChartV1,
  selectedIds: readonly string[],
): EditorClipboard | undefined {
  const selected = new Set(selectedIds);
  const notes = chart.notes.filter((note) => selected.has(note.id)).map((note) => structuredClone(note));
  const events = chart.events.filter((event) => selected.has(event.id)).map((event) => structuredClone(event));
  if (notes.length + events.length === 0) return undefined;
  return {
    notes,
    events,
    anchorTimeUs: Math.min(...[...notes, ...events].map(objectTimeUs)),
  };
}

export function shiftNoteTime(note: NoteV1, deltaTimeUs: number): void {
  if (isSkyAreaNote(note)) {
    for (const segment of note.segments) {
      segment.startUs += deltaTimeUs;
      segment.endUs += deltaTimeUs;
    }
  } else {
    note.timeUs += deltaTimeUs;
  }
}

export type GroundNote = Extract<NoteV1, { type: "tap" | "hold" }>;
export type FlickNote = Extract<NoteV1, { type: "flick" }>;

export function isGroundNote(note: NoteV1): note is GroundNote {
  return note.type === "tap" || note.type === "hold";
}

export function isFlickNote(note: NoteV1): note is FlickNote {
  return note.type === "flick";
}

/**
 * Returns the segment a move of the current selection is scoped to: the active segment of a
 * single, segment-selected SkyArea chain. A single-segment SkyArea moves as a whole.
 */
export function skyAreaMoveSegmentId(
  notes: readonly NoteV1[],
  selection: {
    selectedIds: readonly string[];
    activeSkyAreaSegmentId?: string;
    skyAreaSegmentScopeId?: string;
  },
): string | undefined {
  const { activeSkyAreaSegmentId, selectedIds, skyAreaSegmentScopeId } = selection;
  if (selectedIds.length !== 1 || selectedIds[0] !== skyAreaSegmentScopeId) return undefined;
  const note = notes.find((item) => item.id === skyAreaSegmentScopeId);
  if (!note || !isSkyAreaNote(note) || note.segments.length < 2) return undefined;
  return note.segments.some((segment) => segment.id === activeSkyAreaSegmentId)
    ? activeSkyAreaSegmentId
    : undefined;
}

function movedSkyPoints(
  note: FlickNote | SkyAreaNote,
  skyAreaSegmentId?: string,
) {
  return isSkyAreaNote(note) && skyAreaSegmentId !== undefined
    ? note.segments
      .filter((segment) => segment.id === skyAreaSegmentId)
      .flatMap((segment) => [segment.start, segment.end])
    : noteSkyPoints(note);
}

export function selectionHorizontalDeltas(
  notes: readonly NoteV1[],
  events: readonly ControlEvent[],
  requestedDelta: number,
  skyDenominator?: number,
  skyAreaSegmentId?: string,
): { groundDelta: number; skyDelta: number } {
  const groundNotes = notes.filter(
    (note): note is GroundNote => note.type === "tap" || note.type === "hold",
  );
  const skyNotes = notes.filter(
    (note): note is FlickNote | SkyAreaNote => note.type === "flick" || isSkyAreaNote(note),
  );
  const laneEvents = events.filter(
    (event): event is Extract<ControlEvent, { type: "lane-visibility" }> => event.type === "lane-visibility",
  );
  const horizontalMode = selectionHorizontalMode(notes, events);
  return {
    groundDelta: horizontalMode === "ground"
      ? clampedGroundTranslation(groundNotes, requestedDelta, laneEvents.map((event) => event.lane))
      : 0,
    skyDelta: horizontalMode === "sky" && skyNotes.length > 0
      ? clampedSkyPointTranslation(
        skyNotes.flatMap((note) => movedSkyPoints(note, skyAreaSegmentId)),
        requestedDelta,
        skyDenominator,
      )
      : 0,
  };
}

export function translateNote(
  note: NoteV1,
  deltaTimeUs: number,
  groundDelta: number,
  skyDelta: number,
  skyDenominator?: number,
  skyAreaSegmentId?: string,
): void {
  shiftNoteTime(note, deltaTimeUs);
  if (groundDelta === 0 && skyDelta === 0) return;
  if (note.type === "tap" || note.type === "hold") {
    note.laneStart += groundDelta;
  } else if (note.type === "flick") {
    if (skyDenominator === undefined) {
      note.center = translatedSkyCenter(note.center, skyDelta);
    } else {
      const translated = translatedSkyPoint(
        { center: note.center, width: note.width },
        skyDelta,
        skyDenominator,
      );
      note.center = translated.center;
      note.width = translated.width;
    }
  } else {
    for (const segment of note.segments) {
      if (skyAreaSegmentId !== undefined && segment.id !== skyAreaSegmentId) continue;
      segment.start = skyDenominator === undefined
        ? { ...segment.start, center: translatedSkyCenter(segment.start.center, skyDelta) }
        : translatedSkyPoint(segment.start, skyDelta, skyDenominator);
      segment.end = skyDenominator === undefined
        ? { ...segment.end, center: translatedSkyCenter(segment.end.center, skyDelta) }
        : translatedSkyPoint(segment.end, skyDelta, skyDenominator);
    }
  }
}

export function translateControlEvent(
  event: ControlEvent,
  deltaTimeUs: number,
  groundDelta: number,
): void {
  event.timeUs += deltaTimeUs;
  if (event.type === "lane-visibility") event.lane += groundDelta;
}
