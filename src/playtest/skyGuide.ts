import { SKY_AREA_BOUNDARY_TOLERANCE, skyAreaBoundsAt } from "../core/skyArea";
import type { SkyAreaSegment } from "../core/types";
import { SKY_SCALE, emptyFieldBand, type Flick, type PlayChart } from "../core/playtest";
import { visibleBand, type Band } from "./fieldBand";

type Stroke = { at: number; from: number; to: number; reach: boolean; half: number };

function clamp(x: number, left = 0, right = 1) {
  return Math.max(left, Math.min(right, x));
}

function between(a: number, b: number, progress: number) {
  const t = clamp(progress);
  return a + (b - a) * (3 - 2 * t) * t * t;
}

/** Use the common visible range, falling back to the first channel on
 * incompatible parallel Fields. No single cursor can demonstrate both. */
export function guideBand(segments: Iterable<SkyAreaSegment>, timeUs: number): Band | undefined {
  let first: Band | undefined;
  let left = 0;
  let right = 1;
  for (const segment of segments) {
    const b = skyAreaBoundsAt(segment, timeUs);
    first ??= b;
    left = Math.max(left, b.left);
    right = Math.min(right, b.right);
  }
  // Even disjoint art can share a usable strip after tolerance. Preserve
  // the signed gap until margin() applies the allowance exactly once.
  const common = { left, right };
  return first && (emptyFieldBand(common, SKY_AREA_BOUNDARY_TOLERANCE) ? first : common);
}

function overlap(a: Band, b: Band) {
  return { left: Math.max(a.left, b.left), right: Math.min(a.right, b.right) };
}

function margin(band: Band): Band {
  if (emptyFieldBand(band, SKY_AREA_BOUNDARY_TOLERANCE)) return visibleBand(band);
  return visibleBand({ left: clamp(band.left - SKY_AREA_BOUNDARY_TOLERANCE),
    right: clamp(band.right + SKY_AREA_BOUNDARY_TOLERANCE) });
}

function stroke(target: Flick, field: Band | undefined): Stroke {
  const { timeUs: at } = target;
  const aim = { left: clamp(target.left / SKY_SCALE), right: clamp(target.right / SKY_SCALE) };
  let channel = field ?? { left: 0, right: 1 };
  let hit = overlap(channel, aim);
  if (field && (hit.right - hit.left < .006 || channel.right - channel.left < .006)) {
    channel = margin(field);
    hit = overlap(channel, aim);
  }
  // Use a short stroke in the intersection, not a sweep of the entire
  // arrow. On a shared edge allow a small follow-through within tolerance
  // so the turn need not be sampled at exactly the extremum.
  const reach = hit.left > hit.right;
  if (reach) {
    const edge = channel.left > aim.right ? aim.right : aim.left;
    hit = { left: edge, right: edge };
    channel = { left: 0, right: 1 };
  }
  const length = Math.min(channel.right - channel.left,
    field ? clamp((hit.right - hit.left) * .84, .016, .08) : clamp(aim.right - aim.left, .09, .21));
  const origin = clamp((hit.left + hit.right - length) / 2, channel.left, channel.right - length);
  const right = target.note.direction === "right";
  return { at, from: right ? origin : origin + length, to: right ? origin + length : origin, reach, half: 0 };
}

/** A Field moving against a stroke can drag even the clamped start
 * beyond the endpoint. In that case use the same brief release and
 * re-entry as for a disjoint target, within the available safety time. */
function opposes(s: Stroke, before: Band, after: Band) {
  const a = margin(before);
  const b = margin(after);
  const from = clamp(s.from, a.left, a.right);
  const to = clamp(s.to, b.left, b.right);
  return (to - from) * Math.sign(s.to - s.from) <= .002;
}

function spreadReversals(strokes: Stroke[], rate: number) {
  // Two directions at one instant need a turn. Keep both inside Shiny
  // and leave room for any immediately adjacent strokes.
  for (let i = 0; i + 1 < strokes.length; i++) {
    const a = strokes[i], b = strokes[i + 1];
    if (a.at !== b.at) continue;
    const prev = strokes[i - 1]?.at ?? -Infinity;
    const next = strokes[i + 2]?.at ?? Infinity;
    const half = Math.floor(Math.min(18_000 * rate, 22_000, (a.at - prev) / 4, (next - b.at) / 4));
    a.at -= half;
    b.at += half;
    i++;
  }
}

/** Split a shared corridor between successive like-direction targets.
 * Stop before individual motions get too small, or a return stroke is needed. */
function chain(strokes: Stroke[], rate: number) {
  for (let i = 0; i < strokes.length;) {
    const first = strokes[i];
    const sign = Math.sign(first.to - first.from);
    let from = sign * first.from;
    let to = sign * first.to;
    let j = i + 1;
    while (j < strokes.length) {
      const next = strokes[j];
      if (next.at - strokes[j - 1].at > 100_000 * rate || first.reach || next.reach) break;
      const a = Math.max(from, sign * next.from);
      const b = Math.min(to, sign * next.to);
      if (b - a < .004 * (j - i + 1)) break;
      from = a;
      to = b;
      j++;
    }
    if (j > i + 1) {
      const width = (to - from) / (j - i);
      for (let k = i; k < j; k++) {
        strokes[k].from = sign * (from + width * (k - i));
        strokes[k].to = sign * (from + width * (k - i + 1));
      }
    }
    i = j;
  }
}

/** Precompute a visible gesture, never inputs or grades. The run continues
 * to identify every assisted result separately from actual user input. */
export class SkyGuide {
  private readonly strokes: Stroke[] = [];
  private readonly approach: number;

  constructor(chart: PlayChart) {
    const { strokes } = this;
    const active = new Set<SkyAreaSegment>();
    this.approach = Math.round(125_000 * chart.rate);
    let band: Band | undefined;
    let before: Band | undefined;
    let after: Band | undefined;
    const lead = Math.round(20_000 * chart.rate);
    for (const step of chart.steps) {
      if (step.kind === "skyStart") active.add(step.span.segment);
      if (step.kind === "skyEnd") active.delete(step.span.segment);
      if (step.kind !== "assist" || step.target.family !== "flick") continue;
      const target = step.target;
      const last = strokes.at(-1);
      if (last?.at !== target.timeUs) {
        band = guideBand(active, target.timeUs);
        before = guideBand(active, target.timeUs - lead);
        after = guideBand(active, target.timeUs + lead);
      }
      const s = stroke(target, band);
      if (before && after && opposes(s, before, after)) s.reach = true;
      // Keep one pass per direction even for interleaved, simultaneous rows.
      const same = last && (last.to > last.from) === (s.to > s.from) ? last : strokes.at(-2);
      if (same?.at === s.at && (same.to > same.from) === (s.to > s.from)) {
        // A single pass can demonstrate several simultaneous targets.
        const right = s.to > s.from;
        same.from = right ? Math.min(s.from, same.from) : Math.max(s.from, same.from);
        same.to = right ? Math.max(s.to, same.to) : Math.min(s.to, same.to);
        same.reach ||= s.reach;
      } else strokes.push(s);
    }
    spreadReversals(strokes, chart.rate);
    chain(strokes, chart.rate);
    for (let i = 0; i < strokes.length; i++) {
      const current = strokes[i];
      const before = current.at - (strokes[i - 1]?.at ?? -Infinity);
      const after = (strokes[i + 1]?.at ?? Infinity) - current.at;
      current.half = Math.floor(Math.min((current.reach ? 18_000 : 44_000) * chart.rate, before * .32, after * .32));
    }
  }

  at(timeUs: number, field?: Band): number {
    const { strokes, approach } = this;
    const center = field ? (field.left + field.right) / 2 : .5;
    let lo = 0;
    let hi = strokes.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (strokes[mid].at <= timeUs) lo = mid + 1;
      else hi = mid;
    }
    const prev = strokes[lo - 1];
    const next = strokes[lo];
    const active = prev && timeUs <= prev.at + prev.half ? prev :
      next && timeUs >= next.at - next.half ? next : undefined;
    // Follow rapid Field motion even between two gestures. Limit excursions
    // to the time actually needed for a disjoint target.
    let x = center;
    let reach = false;
    if (active) {
      x = between(active.from, active.to, active.half ? .5 + (timeUs - active.at) / (2 * active.half) : .5);
      reach = active.reach;
    } else {
      const start = prev ? prev.at + prev.half : -Infinity;
      const end = next ? next.at - next.half : Infinity;
      const out = prev?.reach ? approach * .25 : approach;
      const into = next?.reach ? approach * .25 : approach;
      if (end - start <= out + into) {
        x = between(prev.to, next.from, (timeUs - start) / (end - start));
        reach = prev.reach || next.reach;
      } else if (timeUs - start < out) {
        x = between(prev.to, center, (timeUs - start) / out);
        reach = prev.reach;
      } else if (end - timeUs < into) {
        x = between(next.from, center, (end - timeUs) / into);
        reach = next.reach;
      }
    }
    if (!field || reach) return clamp(x);
    const bounds = margin(field);
    return clamp(x, bounds.left, bounds.right);
  }
}
