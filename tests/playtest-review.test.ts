import { describe, expect, it } from "vitest";
import {
  compilePlayChart, displacedSwipe, fieldReading, fieldUnderFlick, PlaySession, replay, ReviewIndex, traceFor, traceIndex,
  type Judgement, type PlayInput, type RunOptions, type PlayRange,
} from "../src/core/playtest";
import type { NoteV1 } from "../src/core";
import { chart, down, flick, hold, move, point, segment, settings, sky, T, tap, up } from "./helpers/playtest";

function review(notes: NoteV1[], inputs: PlayInput[], options: Partial<RunOptions> & { range?: PlayRange } = {}) {
  const session = new PlaySession(compilePlayChart(chart(...notes), options));
  session.feed(inputs);
  const hits = session.finish();
  const index = new ReviewIndex(session);
  const event = (id: string) => hits.find(e => e.target.noteId === id)!;
  return { session, index, hits, event };
}

describe("measuring wide Hold transfers from the input recording", () => {
  const notes = [hold("wide", 2, 2, T, 500_000), tap("embedded", 2)];
  it.each([0, 1, 15_000, 100_000])("distinguishes overlap from a release-first gap of %i µs", gap => {
    for (const pressFirst of [true, false]) {
      const inputs = [down(500_000, 3), ...pressFirst
        ? [down(T, 2), up(T + gap, 3)] : [up(T - gap, 3), down(T, 2)]];
      const { index, event, hits } = review(notes, inputs);
      const strike = event("embedded");
      expect(strike.grade).toBe("exactPlus");
      const [trace] = index.handoffs(strike);
      expect(trace).toMatchObject({
        startUs: 800_000, endUs: 1_200_000,
        overlapsUs: pressFirst ? gap : 0, uncoveredUs: pressFirst ? 0 : gap,
        instantGaps: !pressFirst && !gap ? [T] : [],
      });
      expect(trace.runs.reduce((total, r) => total + r.to - r.from, 0)).toBe(400_000);
      const drop = hits.find(e => e.reason === "interrupted");
      if (pressFirst) expect(drop).toBeUndefined();
      else {
        expect(drop?.interruptedUs).toBe(T - gap);
        expect(index.handoffs(drop!)[0].uncoveredUs).toBe(gap);
      }
    }
  });

  it("keeps the first release across checkpoints, a second gap and a late correction", () => {
    const source = chart(hold("slow", 2, 2, 3 * T, 0));
    source.baseTiming.bpmMicro = 30_000_000;
    const session = new PlaySession(compilePlayChart(source));
    session.feed([down(0, 2), up(450_000, 2), down(460_000, 2)]);
    session.advance(T);
    session.feed([up(0, 2), down(40_000, 2)]);
    const hits = session.finish();
    expect(hits[1]).toMatchObject({ interruptedUs: 0, grade: "near", reason: "interrupted" });
    expect(hits[2].interruptedUs).toBeUndefined();
    const [trace] = new ReviewIndex(session).handoffs(hits[1]);
    expect(trace).toMatchObject({ startUs: 0, uncoveredUs: 50_000 });
    expect(replay(session.chart, session.recording(settings)).finish()).toEqual(hits);
  });

  it("ignores aliases, unrelated keys, repeats and the control reset on resume", () => {
    const { index, event } = review(notes, [
      down(T - 500_000, 3), down(T - 200_000, 3, "alt"), up(T - 170_000, 3), down(T - 160_000, 1),
      { kind: "reset", timeUs: T - 150_000 },
      { kind: "prime", timeUs: T - 150_000, x: 10, keys: [{ code: "K3", lane: 3 }] },
      down(T, 2), down(T + 4_000, 2), up(T + 6_000, 3), up(T + 8_000, 3),
    ]);
    const [trace] = index.handoffs(event("embedded"));
    expect(trace).toMatchObject({ uncoveredUs: 0, overlapsUs: 6_000, instantGaps: [] });
    expect(trace.runs.every(r => [4, 8, 12].includes(r.mask))).toBe(true);
  });

  it("separates both active spans and clips evidence at the practice interval", () => {
    const extra = hold("other", 1, 2, T, 500_000);
    const range = { startUs: T - 40_000, endUs: T + 40_000 };
    const { index, event } = review([...notes, extra], [down(T - 50_000, 3), down(T, 2)], { range });
    const traces = index.handoffs(event("embedded"));
    expect(traces.map(t => [t.hold.id, t.startUs, t.endUs, t.uncoveredUs, t.overlapsUs])).toEqual([
      ["wide", range.startUs, range.endUs, 0, 40_000],
      ["other", range.startUs, range.endUs, 40_000, 0],
    ]);
  });

  it("does not infer a physical key from automatic grades or an unrelated lane", () => {
    const { index, hits } = review(notes, [], { mode: "sky" });
    for (const e of hits) expect(index.handoffs(e)).toEqual([]);
    const manual = review([notes[0], tap("side", 0)], []);
    expect(manual.index.handoffs(manual.event("side"))).toEqual([]);
  });
});

function context(session: PlaySession, e: Judgement) {
  const index = new ReviewIndex(session);
  const points = traceFor(session, e.target, e.evidenceUs, e.inputIndex);
  if (!points.length) return { points, overlays: [] };
  const first = points[0].timeUs, last = points[points.length - 1].timeUs;
  const overlays = index.fieldsFor(e, first, last).map(span => ({
    span, samples: fieldUnderFlick(session, e.target, span, first, last),
  }));
  return { points, overlays };
}

for (const side of ["left", "right"] as const) {
  const axis = (x: number) => side === "left" ? x : T - x;
  const packet = (at: number, from: number, to: number) => {
    const rawX = axis(to);
    const x = Math.max(0, Math.min(T, rawX));
    return { ...move(at, x), dx: rawX - axis(from), ...(x !== rawX && { rawX }) };
  };
  const edge = flick("edge", side, T, axis(100_000), 100_000);
  const field = sky(segment("field", T - 400_000, T + 250_000, point(axis(50_000), 100_000)));
  it("shows the effective " + side + " swipe even when the visible cursor stays at the edge", () => {
    const { session, event, hits } = review([edge, field], [
      packet(T - 500_000, 500_000, -20_000), packet(T, -20_000, -80_000),
    ]);
    const hit = event("edge");
    expect(hit).toMatchObject({ grade: "exactPlus", inputIndex: 1, sweepEndX: axis(0) });
    const { points, overlays } = context(session, hit);
    expect(points.every(p => p.x === axis(0) / T)).toBe(true);
    expect(displacedSwipe(session, hit)).toEqual({ from: axis(60_000) / T, to: axis(0) / T, raw: axis(-80_000) / T });
    const p = points[traceIndex(points, T, hit.inputIndex)];
    expect(fieldReading(overlays[0], p)).toMatchObject({ inside: true, safe: { remainingSafeUs: 300_000 } });
    expect(hits.every(h => h.grade === "exactPlus")).toBe(true);
    expect(replay(session.chart, session.recording(settings)).finish()).toEqual(hits);
  });

  it("keeps the displaced " + side + " packet selected by a later probe across rollback and reversal", () => {
    const note = flick("earlier", side, T, axis(180_000), 20_000);
    const back = flick("back", side === "left" ? "right" : "left", T + 100_000, axis(10_000), 10_000);
    const packets = [packet(T - 400_000, 500_000, 100_000), packet(T - 30_000, 100_000, 50_000),
      packet(T, 50_000, -100_000), packet(T + 100_000, -100_000, 20_000)];
    const { session, event, hits } = review([note, back], packets);
    const hit = event("earlier");
    expect(hit).toMatchObject({ inputIndex: 1, sweepEndX: axis(150_000), errorUs: -30_000, evidenceUs: T });
    expect(displacedSwipe(session, hit)).toEqual({ from: axis(200_000) / T, to: axis(150_000) / T, raw: axis(50_000) / T });
    expect(displacedSwipe(session, event("back"))).toEqual({ from: axis(-100_000) / T,
      to: axis(20_000) / T, raw: axis(20_000) / T });
    const late = new PlaySession(session.chart);
    late.feed([packets[0], packets[2], packets[3]]);
    late.advance(T + 150_000);
    late.push(packets[1]);
    expect(late.finish()).toEqual(hits);
  });

  it("does not invent a separate " + side + " range for ordinary motion, a miss or assistance", () => {
    for (const mode of ["manual", "auto"] as const) {
      for (const inputs of [[], [packet(T, 500_000, 0)]]) {
        const { session, event } = review([edge], inputs, { mode });
        expect(displacedSwipe(session, event("edge"))).toBeUndefined();
      }
    }
  });
}

describe("underlying Fields at the physical Flick packet", () => {
  const field = sky(segment("narrow", T - 500_000, T + 750_000, point(500_000, 100_000)));
  const swipe = flick("brush", "right", T, 620_000, 200_000);
  it.each([520_000, 540_000, 570_000, 570_001, 750_000])("distinguishes a good swipe ending at %i from Field safety", x => {
    const { event, session } = review([swipe, field], [move(T, x), move(T + 175_000, 500_000, x)]);
    const e = event("brush");
    expect(e.grade).toBe("exactPlus");
    const { overlays: [overlay], points } = context(session, e);
    const at = points[traceIndex(points, T, e.inputIndex)];
    const out = x > 570_000;
    expect(fieldReading(overlay, at)).toMatchObject({ inside: !out, safe: { remainingSafeUs: 300_000 } });
    for (const dt of [723, 149_999, 150_000, 150_001, 172_913, 175_000, 180_001]) {
      const r = fieldReading(overlay, { ...at, timeUs: T + dt, x: dt < 175_000 ? x / T : .5, inputIndex: undefined })!;
      expect(r.inside).toBe(!out || dt >= 175_000);
      expect(r.safe.remainingSafeUs).toBe(out ? Math.max(0, 300_000 - 2 * dt) : 300_000);
      expect(r.safe.remainingForcedMissUs).toBe(out && dt >= 150_000 ? 650_000 - dt : 0);
    }
  });

  it("reads two same-instant directions separately on each of two parallel Fields", () => {
    const other = sky(segment("second", T - 400_000, T + 100_000, point(750_000, 100_000)));
    const { event, session } = review([swipe, flick("back", "left"), field, other], [
      move(T, 750_000), move(T, 500_000, 750_000),
    ]);
    for (const id of ["brush", "back"]) {
      const e = event(id);
      const { points, overlays } = context(session, e);
      expect(overlays).toHaveLength(2);
      const p = points[traceIndex(points, T, e.inputIndex)];
      const packets = points.filter(q => q.timeUs === T);
      expect(packets.map(q => q.x)).toEqual([.5, .75, .5]);
      expect(packets.map(q => q.inputIndex)).toEqual([undefined, 0, 1]);
      expect(p).toBe(packets[id === "back" ? 2 : 1]);
      const actual = overlays.map(o => fieldReading(o, p));
      expect(actual.map(s => s?.inside)).toEqual([id === "back", id === "brush"]);
      expect(actual.map(s => s?.safe.broken)).toEqual([false, true]);
    }
  });

  it("matches all individual safety samples over a 12 ms turn, a 1 µs gap and an unscored fragment", () => {
    const a = segment("entry", T - 400_000, T - 6_000, point(100_000));
    const b = segment("quick", a.endUs, T + 6_000, a.end, point(900_000));
    const c = segment("blink", b.endUs + 1, b.endUs + 995, point(900_000));
    const d = segment("exit", c.endUs, T + 500_000, c.end);
    const { session, hits, event } = review([sky(a, b, c, d), swipe], [move(T, 720_000)]);
    const { overlays } = context(session, event("brush"));
    expect(overlays.map(o => o.span.segment.id)).toEqual(["entry", "quick", "blink", "exit"]);
    for (const overlay of overlays) {
      const sample = hits.find(h => h.target.family === "sky" && h.target.span === overlay.span);
      if (!sample) { expect(overlay.span.segment.id).toBe("blink"); continue; }
      const trace = traceFor(session, sample.target);
      for (const p of trace) {
        const got = fieldReading(overlay, p);
        if (!got) continue;
        expect(got.safe.remainingSafeUs).toBe(p.safeUs);
        expect(got.safe.remainingForcedMissUs).toBe(p.forcedUs);
        expect(got.inside).toBe(p.inside);
      }
    }
    expect(overlays[2].samples.length).toBeLessThan(20);
    const first = overlays[0].samples[0];
    expect(fieldReading(overlays[0], { ...first, timeUs: first.timeUs - 1 })).toBeNull();
    expect(overlays[2].samples.at(-1)?.timeUs).toBe(c.endUs);
  });

  it("keeps a clipped end exclusive and suppresses unrelated or assisted overlays", () => {
    const range = { startUs: T - 3_000, endUs: T + 100 };
    const clipped = review([swipe, field], [], { range });
    const trace = context(clipped.session, clipped.event("brush")).overlays[0].samples;
    expect(trace[0].timeUs).toBe(range.startUs);
    expect(trace.at(-1)?.timeUs).toBe(range.endUs - 1);
    const near = review([swipe, sky(segment("other", T + 1, T * 2))], []);
    expect(context(near.session, near.event("brush")).overlays).toHaveLength(0);
    const auto = review([swipe, field], [], { mode: "ground" });
    expect(context(auto.session, auto.event("brush")).overlays).toHaveLength(0);
  });
});
