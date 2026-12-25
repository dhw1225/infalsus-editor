import { TimeBucketIndex } from "../timeIndex";
import type { HoldNote } from "../types";
import type { Judgement, PlayInput, SkySpan } from "./rules";
import type { PlaySession } from "./simulation";

interface Change {
  timeUs: number;
  mask: number;
  release: boolean;
}

export interface Coverage {
  hold: HoldNote;
  startUs: number;
  endUs: number;
  runs: { from: number; to: number; mask: number }[];
  overlapsUs: number;
  uncoveredUs: number;
  instantGaps: number[];
}

function lanes(note: { laneStart: number; laneSpan: number }) {
  return ((1 << note.laneSpan) - 1) << note.laneStart;
}

// Reconstruct physical coverage independently of the grades. Several
// physical keys can hold a lane. A resume restores coverage in one step.
function keyChanges(inputs: readonly PlayInput[]): Change[] {
  const keys = new Map<string, number>();
  const changes: Change[] = [];
  for (const input of inputs) {
    if (input.kind === "move") continue;
    if (input.kind === "down") {
      if (keys.has(input.code)) continue;
      keys.set(input.code, input.lane);
    } else if (input.kind === "up") {
      if (!keys.delete(input.code)) continue;
    } else {
      keys.clear();
      if (input.kind === "prime") for (const { code, lane } of input.keys) keys.set(code, lane);
    }
    let mask = 0;
    for (const lane of keys.values()) mask |= 1 << lane;
    if (mask !== (changes.at(-1)?.mask ?? 0)) {
      changes.push({ timeUs: input.timeUs, mask, release: input.kind === "up" });
    }
  }
  return changes;
}

/** Construct only when opening a completed round's records. No input
 * inspection, indexing or diagram allocation is needed while playing. */
export class ReviewIndex {
  private readonly holds: TimeBucketIndex<HoldNote>;
  private readonly fields: TimeBucketIndex<{ id: string; span: SkySpan }>;
  private changes?: Change[];

  constructor(private readonly session: PlaySession) {
    this.holds = new TimeBucketIndex([...session.chart.holdWindows.keys()].filter(h => h.laneSpan > 1),
      h => h.timeUs, h => h.timeUs + h.durationUs);
    this.fields = new TimeBucketIndex(Array.from(session.state.skySeeds.keys(), (span, i) => ({ id: String(i), span })),
      a => a.span.startUs, a => a.span.endUs);
  }

  /** Return the real spans near a Flick, without joining gaps or assuming
   * all channels share the same safety balance. */
  fieldsFor(event: Judgement, startUs: number, endUs: number) {
    if (event.auto || event.target.family !== "flick") return [];
    const at = event.target.timeUs;
    const contact = at + (event.errorUs ?? 0);
    const end = Math.min(endUs, this.session.chart.range.endUs - 1);
    const spans = this.fields.query(startUs, end).map(a => a.span);
    if (!spans.some(s => s.startUs <= Math.max(at, contact) && s.endUs >= Math.min(at, contact))) return [];
    return spans;
  }

  handoffs(event: Judgement): Coverage[] {
    const { target } = event;
    if (event.auto || (target.family !== "tap" && target.family !== "hold")) return [];
    const at = target.timeUs;
    const mask = lanes(target.note);
    const holds = this.holds.query(at, at).filter(h => target.family === "hold" ? h === target.note : lanes(h) & mask);
    return holds.map(h => this.coverage(h, event));
  }

  private coverage(hold: HoldNote, event: Judgement): Coverage {
    const changes = this.changes ??= keyChanges(this.session.inputs);
    const at = event.target.timeUs;
    const range = this.session.chart.range;
    const startUs = Math.max(hold.timeUs, range.startUs, Math.min(at - 200_000, (event.interruptedUs ?? at) - 50_000));
    const endUs = Math.min(hold.timeUs + hold.durationUs, range.endUs, at + 200_000);
    const coverage: Coverage = { hold, startUs, endUs, runs: [], overlapsUs: 0, uncoveredUs: 0, instantGaps: [] };
    const spanMask = lanes(hold);
    let lo = 0, hi = changes.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (changes[mid].timeUs < startUs) lo = mid + 1;
      else hi = mid;
    }
    let mask = (changes[lo - 1]?.mask ?? 0) & spanMask;
    let from = startUs;
    let released = false;
    const append = (to: number) => {
      if (to <= from) return;
      coverage.runs.push({ from, to, mask });
      if (!mask) coverage.uncoveredUs += to - from;
      else if (mask & (mask - 1)) coverage.overlapsUs += to - from;
      from = to;
    };
    for (let i = lo; i < changes.length && changes[i].timeUs <= endUs; i++) {
      const change = changes[i];
      const next = change.mask & spanMask;
      if (mask === next) continue;
      if (!mask && released && from === change.timeUs) coverage.instantGaps.push(from);
      append(change.timeUs);
      released = change.release && !next;
      mask = next;
    }
    append(endUs);
    return coverage;
  }
}
