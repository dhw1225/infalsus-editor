import { rationalToNumber } from "./rational";
import { applyEasing } from "./skyArea";
import { TimingMap } from "./timing";
import { isSkyAreaNote, noteEndUs, noteStartUs } from "./types";
import type {
  ChartV1,
  ControlEvent,
  Easing,
  FlickDirection,
  NoteV1,
  SkyAreaNote,
} from "./types";

export const TIMELINE_MIN_TIME_US = -5_000_000;
export const TIMELINE_MIN_VIEW_SPAN_US = 250_000;
export const TIMELINE_EMPTY_END_US = 10_000_000;
export const TIMELINE_MIN_LOOP_US = 10_000;

export interface TimelineView {
  startUs: number;
  endUs: number;
}

export interface LoopRange {
  startUs: number;
  endUs: number;
}

export type TimelineObjectKind = Exclude<NoteV1["type"], SkyAreaNote["type"]>
  | "sky-area"
  | ControlEvent["type"];

export interface TimelineSkySegmentPreview {
  startUs: number;
  endUs: number;
  startCenter: number;
  startWidth: number;
  endCenter: number;
  endWidth: number;
  leftEasing: Easing;
  rightEasing: Easing;
}

export interface TimelineObject {
  id: string;
  kind: TimelineObjectKind;
  startUs: number;
  endUs: number;
  sourceIndex: number;
  /** Present for GROUND notes and lane-visibility events so the preview can separate all six lanes. */
  laneStart?: number;
  laneSpan?: number;
  /** Rendering-boundary projection of SKY centre/width into the shared six-lane preview plane. */
  skyCenter?: number;
  skyWidth?: number;
  /** Present for Flick notes so timeline renderers can preserve the authored direction. */
  direction?: FlickDirection;
  skySegments?: TimelineSkySegmentPreview[];
}

const TIMELINE_KIND_ORDER: Record<TimelineObjectKind, number> = {
  tempo: 0,
  "scroll-speed": 1,
  "lane-visibility": 2,
  tap: 3,
  hold: 4,
  flick: 5,
  "sky-area": 6,
};

const TIMELINE_KIND_LABELS: Record<TimelineObjectKind, string> = {
  tempo: "BPM",
  "scroll-speed": "流速",
  "lane-visibility": "轨道显示",
  tap: "Tap",
  hold: "Hold",
  flick: "Flick",
  "sky-area": "SkyArea",
};

export function timelineObjectLabel(kind: TimelineObjectKind): string {
  return TIMELINE_KIND_LABELS[kind];
}

function finiteInteger(value: number, fallback = 0): number {
  return Number.isFinite(value) ? Math.round(value) : fallback;
}

export function timelineObjects(chart: ChartV1): TimelineObject[] {
  const objects: TimelineObject[] = [
    ...chart.events.map((event, sourceIndex) => ({
      id: event.id,
      kind: event.type,
      startUs: event.timeUs,
      endUs: event.timeUs,
      sourceIndex,
      laneStart: event.type === "lane-visibility" ? event.lane : undefined,
      laneSpan: event.type === "lane-visibility" ? 1 : undefined,
    })),
    ...chart.notes.map<TimelineObject>((note, sourceIndex) => {
      const skyArea = isSkyAreaNote(note);
      const skyBounds = note.type === "flick"
        ? skyPreviewBounds([{ center: note.center, width: note.width }])
        : skyArea
          ? skyPreviewBounds(note.segments.flatMap((segment) => [segment.start, segment.end]))
          : undefined;
      const skySegments = skyArea
        ? note.segments.map((segment) => ({
          startUs: segment.startUs,
          endUs: segment.endUs,
          startCenter: rationalToNumber(segment.start.center),
          startWidth: rationalToNumber(segment.start.width),
          endCenter: rationalToNumber(segment.end.center),
          endWidth: rationalToNumber(segment.end.width),
          leftEasing: segment.leftEasing,
          rightEasing: segment.rightEasing,
        }))
        : undefined;
      return {
        id: note.id,
        kind: skyArea ? "sky-area" : note.type,
        startUs: noteStartUs(note),
        endUs: noteEndUs(note),
        sourceIndex,
        laneStart: note.type === "tap" || note.type === "hold" ? note.laneStart : undefined,
        laneSpan: note.type === "tap" || note.type === "hold" ? note.laneSpan : undefined,
        skyCenter: skyBounds?.center,
        skyWidth: skyBounds?.width,
        direction: note.type === "flick" ? note.direction : undefined,
        skySegments,
      };
    }),
  ];
  return objects.sort((left, right) => (
    left.startUs - right.startUs
    || TIMELINE_KIND_ORDER[left.kind] - TIMELINE_KIND_ORDER[right.kind]
    || left.sourceIndex - right.sourceIndex
    || left.id.localeCompare(right.id)
  ));
}

export function timelineSkySegmentBoundsAt(
  segment: TimelineSkySegmentPreview,
  progress: number,
): { left: number; right: number } {
  const startLeft = segment.startCenter - segment.startWidth / 2;
  const startRight = segment.startCenter + segment.startWidth / 2;
  const endLeft = segment.endCenter - segment.endWidth / 2;
  const endRight = segment.endCenter + segment.endWidth / 2;
  return {
    left: startLeft + (endLeft - startLeft) * applyEasing(segment.leftEasing, progress),
    right: startRight + (endRight - startRight) * applyEasing(segment.rightEasing, progress),
  };
}

function skyPreviewBounds(points: Array<{ center: { numerator: number; denominator: number }; width: { numerator: number; denominator: number } }>): { center: number; width: number } | undefined {
  let minimum = Number.POSITIVE_INFINITY;
  let maximum = Number.NEGATIVE_INFINITY;
  for (const point of points) {
    const center = rationalToNumber(point.center);
    const halfWidth = rationalToNumber(point.width) / 2;
    minimum = Math.min(minimum, center - halfWidth);
    maximum = Math.max(maximum, center + halfWidth);
  }
  if (!Number.isFinite(minimum) || !Number.isFinite(maximum)) return undefined;
  return { center: (minimum + maximum) / 2, width: Math.max(0, maximum - minimum) };
}

export function adjacentTimelineObject(
  objects: readonly TimelineObject[],
  currentTimeUs: number,
  selectedIds: readonly string[],
  direction: -1 | 1,
): TimelineObject | undefined {
  if (objects.length === 0) return undefined;
  const selectedIndex = selectedIds.length === 1
    ? objects.findIndex((object) => object.id === selectedIds[0])
    : -1;
  if (selectedIndex >= 0) {
    return objects[(selectedIndex + direction + objects.length) % objects.length];
  }
  const timeUs = finiteInteger(currentTimeUs);
  if (direction > 0) {
    return objects.find((object) => object.startUs >= timeUs) ?? objects[0];
  }
  return [...objects].reverse().find((object) => object.startUs <= timeUs) ?? objects.at(-1);
}

export function timelineContentBounds(chart: ChartV1, audioDurationUs: number): TimelineView {
  const objects = timelineObjects(chart);
  const earliestObjectUs = objects.length > 0
    ? Math.min(...objects.map((object) => object.startUs))
    : 0;
  const latestObjectUs = objects.length > 0
    ? Math.max(...objects.map((object) => object.endUs))
    : 0;
  const timing = new TimingMap(chart);
  const barDurationUs = timing.durationUsForBeats(
    chart.baseTiming.offsetUs,
    rationalToNumber(chart.baseTiming.beats),
  );
  const startUs = Math.max(
    TIMELINE_MIN_TIME_US,
    Math.min(0, chart.baseTiming.offsetUs, earliestObjectUs),
  );
  const emptyDefaultEndUs = objects.length === 0 && finiteInteger(audioDurationUs) <= 0
    ? TIMELINE_EMPTY_END_US
    : 0;
  const contentEndUs = Math.max(
    emptyDefaultEndUs,
    finiteInteger(audioDurationUs),
    latestObjectUs,
    chart.baseTiming.offsetUs + barDurationUs,
  );
  const paddingUs = Math.min(1_000_000, Math.max(100_000, Math.round((contentEndUs - startUs) * 0.03)));
  return { startUs, endUs: contentEndUs + paddingUs };
}

export function normalizeTimelineView(
  view: TimelineView,
  bounds: TimelineView,
  minimumSpanUs = TIMELINE_MIN_VIEW_SPAN_US,
): TimelineView {
  const safeBoundsStart = finiteInteger(Math.min(bounds.startUs, bounds.endUs), TIMELINE_MIN_TIME_US);
  const safeBoundsEnd = finiteInteger(Math.max(bounds.startUs, bounds.endUs), safeBoundsStart + minimumSpanUs);
  const boundsSpan = Math.max(minimumSpanUs, safeBoundsEnd - safeBoundsStart);
  const requestedStart = finiteInteger(Math.min(view.startUs, view.endUs), safeBoundsStart);
  const requestedEnd = finiteInteger(Math.max(view.startUs, view.endUs), requestedStart + minimumSpanUs);
  const span = Math.min(boundsSpan, Math.max(minimumSpanUs, requestedEnd - requestedStart));
  let startUs = requestedStart;
  let endUs = startUs + span;
  if (startUs < safeBoundsStart) {
    startUs = safeBoundsStart;
    endUs = startUs + span;
  }
  if (endUs > safeBoundsEnd) {
    endUs = safeBoundsEnd;
    startUs = endUs - span;
  }
  return { startUs: Math.round(startUs), endUs: Math.round(endUs) };
}

export function panTimelineView(
  view: TimelineView,
  deltaUs: number,
  bounds: TimelineView,
): TimelineView {
  return normalizeTimelineView({
    startUs: view.startUs + finiteInteger(deltaUs),
    endUs: view.endUs + finiteInteger(deltaUs),
  }, bounds);
}

/** A factor below 1 zooms in; a factor above 1 zooms out. */
export function zoomTimelineView(
  view: TimelineView,
  anchorUs: number,
  factor: number,
  bounds: TimelineView,
): TimelineView {
  if (!Number.isFinite(factor) || factor <= 0) return normalizeTimelineView(view, bounds);
  const span = Math.max(1, view.endUs - view.startUs);
  const safeAnchor = Number.isFinite(anchorUs) ? anchorUs : (view.startUs + view.endUs) / 2;
  const ratio = Math.min(1, Math.max(0, (safeAnchor - view.startUs) / span));
  const nextSpan = span * factor;
  return normalizeTimelineView({
    startUs: safeAnchor - nextSpan * ratio,
    endUs: safeAnchor + nextSpan * (1 - ratio),
  }, bounds);
}

export function timelineXAtTime(timeUs: number, view: TimelineView, width: number): number {
  const span = Math.max(1, view.endUs - view.startUs);
  return (timeUs - view.startUs) / span * Math.max(1, width);
}

export function timelineTimeAtX(x: number, view: TimelineView, width: number): number {
  const ratio = Math.min(1, Math.max(0, x / Math.max(1, width)));
  return Math.round(view.startUs + (view.endUs - view.startUs) * ratio);
}

export interface TimelineSecondTick {
  timeUs: number;
  major: boolean;
}

export function timelineSecondTickStepUs(view: TimelineView, width: number): number {
  const targetUs = Math.max(1, (view.endUs - view.startUs) * 80 / Math.max(1, width));
  const magnitude = 10 ** Math.floor(Math.log10(targetUs));
  for (const multiplier of [1, 2, 5, 10]) {
    const candidate = magnitude * multiplier;
    if (candidate >= targetUs) return Math.max(1_000, Math.round(candidate));
  }
  return Math.max(1_000, Math.round(magnitude * 10));
}

export function timelineSecondTicks(view: TimelineView, width: number): TimelineSecondTick[] {
  const majorStepUs = timelineSecondTickStepUs(view, width);
  const minorStepUs = Math.max(1_000, Math.round(majorStepUs / 5));
  const first = Math.ceil(view.startUs / minorStepUs) * minorStepUs;
  const result: TimelineSecondTick[] = [];
  for (let timeUs = first; timeUs <= view.endUs; timeUs += minorStepUs) {
    const majorPosition = timeUs / majorStepUs;
    result.push({
      timeUs,
      major: Math.abs(majorPosition - Math.round(majorPosition)) < 1e-6,
    });
  }
  return result;
}

export interface WaveformLevelDescriptor {
  blockFrames: number;
}

export function selectWaveformLevel<T extends WaveformLevelDescriptor>(
  levels: readonly T[],
  sampleRate: number,
  view: TimelineView,
  width: number,
): T | undefined {
  if (levels.length === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0) return undefined;
  const targetBlockFrames = (view.endUs - view.startUs) / 1_000_000
    * sampleRate / Math.max(1, width);
  let selected = levels[0];
  for (const level of levels) {
    if (level.blockFrames > targetBlockFrames * 2) break;
    selected = level;
  }
  return selected;
}

export function normalizeLoopRange(
  range: LoopRange,
  bounds: TimelineView,
  minimumDurationUs = TIMELINE_MIN_LOOP_US,
): LoopRange | undefined {
  if (!Number.isFinite(range.startUs) || !Number.isFinite(range.endUs)) return undefined;
  const lower = Math.min(bounds.startUs, bounds.endUs);
  const upper = Math.max(bounds.startUs, bounds.endUs);
  if (upper - lower < minimumDurationUs) return undefined;
  let startUs = Math.max(lower, Math.min(range.startUs, range.endUs));
  let endUs = Math.min(upper, Math.max(range.startUs, range.endUs));
  if (endUs - startUs < minimumDurationUs) {
    endUs = Math.min(upper, startUs + minimumDurationUs);
    startUs = Math.max(lower, endUs - minimumDurationUs);
  }
  return { startUs: Math.round(startUs), endUs: Math.round(endUs) };
}
