import {
  noteEndUs,
  noteStartUs,
  type ChartV1,
  type ControlEvent,
  type NoteV1,
} from "../../core";

interface IntervalEntry<T> {
  readonly item: T;
  readonly sourceIndex: number;
  readonly startUs: number;
  readonly endUs: number;
}

interface IntervalNode<T> {
  readonly entry: IntervalEntry<T>;
  readonly left?: IntervalNode<T>;
  readonly right?: IntervalNode<T>;
  readonly minStartUs: number;
  readonly maxEndUs: number;
}

export interface PerspectiveVisibleObjects {
  readonly notes: readonly NoteV1[];
  readonly events: readonly ControlEvent[];
}

export interface PerspectiveVisibilityIndex {
  readonly noteCount: number;
  readonly eventCount: number;
  /**
   * Returns objects whose closed time interval intersects the closed query
   * window. Results retain their order in the source chart.
   */
  query(startUs: number, endUs: number): PerspectiveVisibleObjects;
}

function normalizedInterval(startUs: number, endUs: number): readonly [number, number] {
  return startUs <= endUs ? [startUs, endUs] : [endUs, startUs];
}

function createEntries<T>(
  items: readonly T[],
  intervalOf: (item: T) => readonly [number, number],
): IntervalEntry<T>[] {
  return items.map((item, sourceIndex) => {
    const [rawStartUs, rawEndUs] = intervalOf(item);
    const [startUs, endUs] = normalizedInterval(rawStartUs, rawEndUs);
    return { item, sourceIndex, startUs, endUs };
  });
}

function buildIntervalTree<T>(entries: readonly IntervalEntry<T>[]): IntervalNode<T> | undefined {
  if (entries.length === 0) return undefined;
  const sorted = [...entries].sort((left, right) => (
    left.startUs - right.startUs
      || left.endUs - right.endUs
      || left.sourceIndex - right.sourceIndex
  ));

  const build = (start: number, end: number): IntervalNode<T> | undefined => {
    if (start >= end) return undefined;
    const middle = start + Math.floor((end - start) / 2);
    const left = build(start, middle);
    const right = build(middle + 1, end);
    const entry = sorted[middle];
    return {
      entry,
      left,
      right,
      minStartUs: Math.min(entry.startUs, left?.minStartUs ?? Infinity, right?.minStartUs ?? Infinity),
      maxEndUs: Math.max(entry.endUs, left?.maxEndUs ?? -Infinity, right?.maxEndUs ?? -Infinity),
    };
  };

  return build(0, sorted.length);
}

function queryIntervalTree<T>(
  root: IntervalNode<T> | undefined,
  startUs: number,
  endUs: number,
): readonly T[] {
  if (!root) return Object.freeze([] as T[]);
  const matches: IntervalEntry<T>[] = [];

  const visit = (node: IntervalNode<T> | undefined) => {
    if (!node || node.minStartUs > endUs || node.maxEndUs < startUs) return;
    visit(node.left);
    if (node.entry.startUs <= endUs && node.entry.endUs >= startUs) {
      matches.push(node.entry);
    }
    visit(node.right);
  };

  visit(root);
  matches.sort((left, right) => left.sourceIndex - right.sourceIndex);
  return Object.freeze(matches.map(({ item }) => item));
}

/**
 * Builds a read-only snapshot of chart object intervals. Rebuild the index
 * when the chart changes; source arrays and chart objects are never mutated.
 */
export function createPerspectiveVisibilityIndex(
  chart: Pick<ChartV1, "notes" | "events">,
): PerspectiveVisibilityIndex {
  const noteEntries = createEntries(chart.notes, (note) => [noteStartUs(note), noteEndUs(note)]);
  const eventEntries = createEntries(chart.events, (event) => [event.timeUs, event.timeUs]);
  const noteTree = buildIntervalTree(noteEntries);
  const eventTree = buildIntervalTree(eventEntries);

  return Object.freeze({
    noteCount: noteEntries.length,
    eventCount: eventEntries.length,
    query(rawStartUs: number, rawEndUs: number): PerspectiveVisibleObjects {
      if (Number.isNaN(rawStartUs) || Number.isNaN(rawEndUs)) {
        return Object.freeze({
          notes: Object.freeze([] as NoteV1[]),
          events: Object.freeze([] as ControlEvent[]),
        });
      }
      const [startUs, endUs] = normalizedInterval(rawStartUs, rawEndUs);
      return Object.freeze({
        notes: queryIntervalTree(noteTree, startUs, endUs),
        events: queryIntervalTree(eventTree, startUs, endUs),
      });
    },
  });
}
