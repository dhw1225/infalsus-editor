import type { GroundNote, PlayChart } from "../core/playtest";

interface Chord {
  at: number;
  starts: number[];
  ends: number[];
  heads: GroundNote[];
  next: number[];
}

function mask(note: GroundNote) {
  return ((1 << note.laneSpan) - 1) << note.laneStart;
}

/** Choose a covered finger with the most time until its next required
 * single-lane attack. Prefer an already held one when equally suitable. */
function pick(choices: number, next: readonly number[], keep = 0) {
  let bit = 0;
  let best = -Infinity;
  for (let i = 0; i < 6; i++) {
    if (!(choices & (1 << i))) continue;
    if (next[i] > best || (next[i] === best && (keep & (1 << i)) && !(keep & bit))) {
      best = next[i];
      bit = 1 << i;
    }
  }
  return bit;
}

function chords(chart: PlayChart) {
  const list: Chord[] = [];
  for (const step of chart.steps) {
    const head = step.kind === "assist" && step.target.part === "head" &&
      (step.target.family === "tap" || step.target.family === "hold") ? step.target.note : undefined;
    if (!head && step.kind !== "holdStart" && step.kind !== "holdEnd") continue;
    const at = step.at - chart.assistShiftUs;
    let chord = list.at(-1);
    if (!chord || chord.at !== at) {
      chord = { at, heads: [], starts: [], ends: [], next: [] };
      list.push(chord);
    }
    if (head) chord.heads.push(head);
    else if (step.kind === "holdStart") chord.starts.push(mask(step.note));
    else if (step.kind === "holdEnd") chord.ends.push(mask(step.note));
  }
  const next = Array<number>(6).fill(Infinity);
  for (let i = list.length - 1; i >= 0; i--) {
    const chord = list[i];
    chord.next = next.slice();
    for (const head of chord.heads) if (head.laneSpan === 1) next[head.laneStart] = chord.at;
  }
  return list;
}

/** Presentation only. Chord heads create new presses. A sustained note can
 * hand off to that new finger before the old one lifts. Ticks never retrigger
 * the keys. Arbitrary impossible chords still receive assisted grading. */
export class GroundGuide {
  private readonly changes: { at: number; mask: number }[] = [];

  constructor(chart: PlayChart) {
    const list = chords(chart);
    const spans = new Map<number, number>();
    let held = 0;
    for (let i = 0; i < list.length; i++) {
      const { heads, starts, ends, next, at } = list[i];
      for (const range of ends) {
        const count = spans.get(range) ?? 0;
        if (count > 1) spans.set(range, count - 1);
        else spans.delete(range);
      }
      for (const range of starts) spans.set(range, (spans.get(range) ?? 0) + 1);

      let attacks = 0;
      for (const head of heads.sort((a, b) => a.laneSpan - b.laneSpan)) {
        const choices = mask(head) & ~attacks;
        attacks |= pick((choices & ~held) || choices, next);
      }
      let sustain = 0;
      for (const range of spans.keys()) {
        if (!(sustain & range)) sustain |= pick((range & (held | attacks)) || range, next, held);
      }
      // Briefly show both hands on a transfer, then free the outgoing
      // lane well before the next attack, even at high density.
      const pressed = attacks ? held | attacks | sustain : sustain;
      const gap = (list[i + 1]?.at ?? Infinity) - at;
      const release = at + Math.floor(Math.min(55_000 * chart.rate, gap / 2));
      if (pressed !== held) this.changes.push({ at, mask: pressed });
      if (pressed !== sustain) this.changes.push({ at: release, mask: sustain });
      held = sustain;
    }
  }

  maskAt(timeUs: number) {
    let lo = 0;
    let hi = this.changes.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.changes[mid].at <= timeUs) lo = mid + 1;
      else hi = mid;
    }
    return lo ? this.changes[lo - 1].mask : 0;
  }
}
