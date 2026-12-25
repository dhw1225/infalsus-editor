import { isSkyAreaNote, type ChartV1 } from "../core/types";
import type { PlayRange } from "../core/playtest";
import { clockLabel } from "./practice";

export type Handle = "startUs" | "endUs";

/** Imported selections and hand-entered lead-ins can extend beyond the audio. */
export function timelineBounds(whole: PlayRange, range: PlayRange): PlayRange {
  return {
    startUs: Math.min(whole.startUs, range.startUs),
    endUs: Math.max(whole.endUs, range.endUs),
  };
}

/** Fit the selected passage with room for both handles. For a single head
 * show at least a second of context if available, biased back from the edges. */
export function focusRange(bounds: PlayRange, range: PlayRange): PlayRange | undefined {
  const length = range.endUs - range.startUs;
  const duration = bounds.endUs - bounds.startUs;
  const width = Math.max(1_000_000, length + Math.min(Math.ceil(length / 2), Math.floor((duration - length) / 2)));
  if (width >= duration) return undefined;
  const from = range.startUs - Math.floor((width - length) / 2);
  const startUs = Math.max(bounds.startUs, Math.min(bounds.endUs - width, from));
  return { startUs, endUs: startUs + width };
}

export function positionIn({ startUs, endUs }: PlayRange, timeUs: number) {
  return (timeUs - startUs) / (endUs - startUs);
}

export function timeIn({ startUs, endUs }: PlayRange, fraction: number) {
  if (fraction <= 0) return startUs;
  if (fraction >= 1) return endUs;
  return startUs + Math.round(fraction * (endUs - startUs));
}

/** Direct manipulation never crosses handles. A click beyond the old B
 * starts a fresh section from that point to the end of the song. */
export function moveHandle(
  range: PlayRange, bounds: PlayRange, side: Handle, timeUs: number, seek = false,
): PlayRange {
  if (side === "endUs") {
    return { ...range, endUs: Math.min(bounds.endUs, Math.max(range.startUs + 1, timeUs)) };
  }
  const endUs = seek && timeUs >= range.endUs ? bounds.endUs : range.endUs;
  return { startUs: Math.max(bounds.startUs, Math.min(endUs - 1, timeUs)), endUs };
}

/** A chord is one navigation stop. Expose each Field segment, including
 * boundaries in a chain, without expanding sustain samples. */
export function noteStops(chart: ChartV1) {
  const stops = new Set<number>();
  for (const note of chart.notes) {
    if (isSkyAreaNote(note)) {
      for (const segment of note.segments) stops.add(segment.startUs);
    } else stops.add(note.timeUs);
  }
  return [...stops].sort((a, b) => a - b);
}

export function adjacentStop(stops: readonly number[], timeUs: number, direction: -1 | 1) {
  let lo = 0;
  let hi = stops.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (stops[mid] < timeUs || (direction === 1 && stops[mid] === timeUs)) lo = mid + 1;
    else hi = mid;
  }
  return stops[direction === 1 ? lo : lo - 1] as number | undefined;
}

export function rangeLabels({ startUs, endUs }: PlayRange) {
  const precision = clockLabel(startUs) === clockLabel(endUs) ? 6 : 3;
  return [clockLabel(startUs, precision), clockLabel(endUs, precision)];
}

export function rulerLabels(bounds: PlayRange) {
  const durationUs = bounds.endUs - bounds.startUs;
  const digits = durationUs >= 10_000_000 ? 0 : durationUs >= 1_000_000 ? 1 : durationUs >= 10_000 ? 3 : 6;
  const divisions = durationUs < 8 ? 1 : 4;
  return Array.from({ length: divisions + 1 }, (_, i) => clockLabel(timeIn(bounds, i / divisions), digits));
}

export const MAP_WIDTH = 1024;

/** Seven fixed rows, independent of chart length. Prefix sums merge occupied
 * pixels so even a dense imported chart produces a bounded number of SVG runs. */
export function scoreMap(chart: ChartV1, bounds: PlayRange) {
  const rows = Array.from({ length: 7 }, () => new Int32Array(MAP_WIDTH + 1));
  const slot = (t: number) => Math.max(0, Math.min(MAP_WIDTH - 1, Math.floor(positionIn(bounds, t) * MAP_WIDTH)));
  const span = (row: number, startUs: number, endUs: number) => {
    if (startUs >= bounds.endUs || endUs < bounds.startUs) return;
    rows[row][slot(startUs)]++;
    rows[row][slot(endUs) + 1]--;
  };
  const flicks = new Set<number>();
  for (const note of chart.notes) {
    if (isSkyAreaNote(note)) {
      for (const s of note.segments) span(0, s.startUs, s.endUs);
    } else if (note.type === "flick") {
      if (note.timeUs >= bounds.startUs && note.timeUs < bounds.endUs) flicks.add(slot(note.timeUs));
    } else {
      const end = note.timeUs + (note.type === "hold" ? note.durationUs : 0);
      for (let lane = Math.max(0, note.laneStart); lane < Math.min(6, note.laneStart + note.laneSpan); lane++) {
        span(1 + lane, note.timeUs, end);
      }
    }
  }
  const paths = rows.map((row, i) => {
    let path = "";
    let depth = 0;
    for (let x = 0; x <= MAP_WIDTH; x++) {
      if (!row[x]) continue;
      const before = depth;
      depth += row[x];
      if (!before && depth) path += "M" + x + " " + (i ? 12 + i * 5 : 7);
      if (before && !depth) path += "H" + x;
    }
    return path;
  });
  return {
    sky: paths[0], ground: paths.slice(1).join(""),
    flicks: [...flicks].map((x) => "M" + x + " 2v10").join(""),
  };
}
