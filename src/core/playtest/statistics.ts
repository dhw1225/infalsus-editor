import { emptyCounts, type Family, type Judgement, type Motion, type PlayInput } from "./rules";

export function median(values: readonly number[]): number | undefined {
  if (!values.length) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >>> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function timingStats(errors: readonly number[]) {
  if (!errors.length) return undefined;
  const mean = errors.reduce((a, b) => a + b, 0) / errors.length;
  const sd = Math.sqrt(errors.reduce((n, e) => n + (e - mean) ** 2, 0) / errors.length);
  const early = errors.filter((e) => e < 0).length;
  const late = errors.filter((e) => e > 0).length;
  return { mean, sd, early, late, median: median(errors)!, size: errors.length };
}

export function calibrate(errorsUs: readonly number[]) {
  const center = median(errorsUs);
  if (center === undefined) return undefined;
  const mad = median(errorsUs.map((t) => Math.abs(t - center)))!;
  const kept = errorsUs.filter((t) => Math.abs(t - center) <= Math.max(12_000, 3 * 1.4826 * mad));
  const stats = timingStats(kept)!;
  return {
    ...stats, rejected: errorsUs.length - kept.length,
    recommendedUs: kept.length < 5 ? undefined : Math.round(stats.median),
  };
}

function intervals() {
  const gaps: number[] = [];
  let idle = 0;
  let same = 0;
  let over = 0;
  let maxUs = 0;
  return {
    add(delta: number) {
      if (delta === 0) same++;
      if (delta > 100_000) idle++;
      else {
        gaps.push(delta);
        if (delta > 8_000) over++;
      }
      maxUs = Math.max(maxUs, delta);
    },
    finish() {
      gaps.sort((a, b) => a - b);
      const at = (p: number) => gaps[Math.ceil(p * gaps.length) - 1];
      return {
        size: gaps.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), activeMaxUs: gaps.at(-1),
        over8: gaps.length ? over / gaps.length : 0, same, idle, maxUs,
      };
    },
  };
}

/** A single uninterrupted device check, without retaining a path or keyboard log. */
export function deviceIntervals(timesUs: readonly number[]) {
  const sorted = timesUs.slice().sort((a, b) => a - b);
  const stats = intervals();
  for (let i = 1; i < sorted.length; i++) stats.add(sorted[i] - sorted[i - 1]);
  return stats.finish();
}

/** Device-time intervals. Pauses and the idle gaps over 100 ms are counted separately. */
export function pointerIntervals(inputs: readonly PlayInput[], rate: number) {
  const stats = intervals();
  let last: Motion | undefined;
  for (const input of inputs) {
    if (input.kind === "reset" || input.kind === "prime") last = undefined;
    if (input.kind !== "move") continue;
    if (last) {
      // Device and chart timestamps have independent origins. An older
      // recording may omit device time for one or both samples of a pair.
      const delta = input.deviceUs !== undefined && last.deviceUs !== undefined
        ? input.deviceUs - last.deviceUs : Math.round((input.timeUs - last.timeUs) / rate);
      if (delta < 0) continue;
      stats.add(delta);
    }
    last = input;
  }
  return stats.finish();
}

class Group {
  readonly counts = emptyCounts();
  readonly errorsUs: number[] = [];
  total = 0;
  assisted = 0;

  add(event: Judgement): void {
    this.counts[event.grade]++;
    this.total++;
    if (event.auto) this.assisted++;
    else if (event.errorUs !== undefined) this.errorsUs.push(event.errorUs);
  }

  get stats() { return timingStats(this.errorsUs); }
}

export const ERROR_BIN_US = 10_000;
export const ERROR_RADIUS = 10;

export function analyze(events: readonly Judgement[]) {
  const groups: Record<Family, Group> = { tap: new Group(), hold: new Group(), flick: new Group(), sky: new Group() };
  const lanes = Array.from({ length: 6 }, () => new Group());
  const histogram = Array<number>(2 * ERROR_RADIUS + 1).fill(0);
  const total = new Group();
  const timed: Judgement[] = [];
  for (const event of events) {
    total.add(event);
    groups[event.target.family].add(event);
    // Attribute an error only to the actual pressed lane. A wide BREAK without
    // an input belongs to its family, not to every key it could have taken.
    if (event.lane !== undefined) lanes[event.lane].add(event);
    if (event.errorUs === undefined || event.auto) continue;
    const bin = Math.sign(event.errorUs) * Math.round(Math.abs(event.errorUs) / ERROR_BIN_US);
    histogram[ERROR_RADIUS + Math.max(-ERROR_RADIUS, Math.min(ERROR_RADIUS, bin))]++;
    timed.push(event);
  }
  return { total, groups, lanes, histogram, timed, stats: total.stats };
}
