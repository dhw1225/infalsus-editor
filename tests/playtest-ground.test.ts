import { describe, expect, it } from "vitest";
import { classifyTiming, compilePlayChart, PlaySession, timingGrade, type Grade, type PlayInput } from "../src/core/playtest";
import { chart, down, hold, play, rng, T, tap, up } from "./helpers/playtest";

describe("retail timing domains and internal directions", () => {
  for (const family of ["tap", "hold", "flick", "sky"] as const) {
    const ground = family === "tap" || family === "hold";
    const center = ground ? 25_000 : 50_000;
    const perfect = 2 * center;
    const near = 4 * center;
    it.each([-1, 0, 1])("distinguishes early, late, pending and bad for " + family + " at edge + %i µs", (d) => {
      expect(classifyTiming(d, family)).toBe("shiny");
      expect(classifyTiming(-(center + d), family)).toBe(d > 0 ? "perfectEarly" : "shiny");
      expect(classifyTiming(center + d, family)).toBe(d > 0 ? "perfectLate" : "shiny");
      expect(classifyTiming(-(perfect + d), family)).toBe(d > 0 ? "nearEarly" : "perfectEarly");
      expect(classifyTiming(perfect + d, family)).toBe(d > 0 ? "nearLate" : "perfectLate");
      expect(classifyTiming(-(near + d), family)).toBe(d > 0 ? (ground ? "bad" : "none") : "nearEarly");
      expect(classifyTiming(near + d, family)).toBe(d > 0 ? "miss" : "nearLate");
      expect(classifyTiming(-(150_000 + d), family)).toBe(ground ? (d > 0 ? "none" : "bad") : "nearEarly");
      expect(classifyTiming(150_000 + d, family)).toBe(ground ? "miss" : "nearLate");
      expect(classifyTiming(-500_000, family)).toBe("none");
      expect(classifyTiming(500_000, family)).toBe("miss");
    });
  }
});

const levels = [
  [25_000, "exactPlus", "exact"],
  [50_000, "exact", "near"],
  [100_000, "near", "break"],
] as const;
for (const sign of [-1, 1]) {
  describe(sign < 0 ? "early" : "late", () => {
    for (const [limit, on, off] of levels) {
      for (const delta of [-1, 0, 1]) {
        const error = sign * (limit + delta);
        const expected = delta > 0 ? off : on;
        it("grades heads and actual sustain input at " + error + " µs", () => {
          for (const note of [tap(), hold()]) {
            const [hit] = play([note], [down(T + error)]);
            expect(hit).toMatchObject({ grade: expected, target: { part: "head" } });
            expect(hit.errorUs).toBe(expected === "break" ? undefined : error);
            if (expected === "break") expect(hit.reason).toBe(sign < 0 ? "premature" : "unplayed");
          }
          const a = T + 250_000;
          const inputs = sign > 0 ? [down(a + error)] : [down(T), up(a + error)];
          const tail = play([hold("h", 1, 1, 250_000)], inputs).at(-1)!;
          expect(tail.grade).toBe(expected);
          expect(tail.errorUs).toBeUndefined();
          expect(tail.evidenceUs).toBe(expected === "near" || expected === "exact" ? a + error : undefined);
          expect(timingGrade(error * 2, true)).toBe(expected === "break" ? undefined : expected);
        });
      }
    }
  });
}

describe("consuming ground inputs", () => {
  it.each([-150_001, -150_000, -149_999, -100_001, -100_000, 0, 100_000, 100_001])("consumes at %i µs", (error) => {
    const run = new PlaySession(compilePlayChart(chart(tap())));
    run.push(down(T + error));
    const event = run.finish()[0];
    if (error < -150_000 || error > 100_000) {
      expect(event).toMatchObject({ decidedUs: T + 100_001, grade: "break", reason: "unplayed" });
    } else if (error < -100_000) {
      expect(event).toMatchObject({ decidedUs: T + error, grade: "break", reason: "premature" });
    } else {
      expect(event).toMatchObject({ errorUs: error, grade: error === 0 ? "exactPlus" : "near" });
    }
  });

  const ranges = [[0, 1], [5, 1]];
  for (let a = 1; a <= 4; a++) for (let b = a; b <= 4; b++) ranges.push([a, b - a + 1]);
  it.each(ranges)("tests every lane against span %i + %i including OFF", (start, span) => {
    for (let lane = 0; lane < 6; lane++) {
      const match = lane >= start && lane < start + span;
      const c = chart(tap("t", start, span), hold("h", start, span, 500_000, T * 2));
      c.events.push({ type: "lane-visibility", timeUs: T, id: "dark", lane, enabled: false });
      const run = new PlaySession(compilePlayChart(c));
      run.feed([down(T, lane), up(T + 1, lane), down(2 * T, lane)]);
      expect(run.finish().map((e) => e.grade)).toEqual(Array(4).fill(match ? "exactPlus" : "break"));
    }
  });

  const wide = tap("wide", 1, 2);
  const narrow = tap("narrow", 2);
  const other = tap("other", 2, 2);
  it.each([
    { notes: [wide], keys: [1, 2], hits: ["wide"] },
    { notes: [wide, narrow], keys: [2, 1], hits: ["wide"] },
    { notes: [wide, narrow], keys: [1, 2], hits: ["wide", "narrow"] },
    { notes: [narrow, wide], keys: [2, 1], hits: ["narrow", "wide"] },
    { notes: [wide, other], keys: [2, 3], hits: ["wide", "other"] },
    { notes: [wide, other], keys: [3, 2], hits: ["other", "wide"] },
    { notes: [wide, other], keys: [2, 1], hits: ["wide"] },
    { notes: [wide, { ...wide, id: "copy" }], keys: [2, 1], hits: ["wide", "copy"] },
    { notes: [wide, { ...wide, id: "copy" }], keys: [2, 2], hits: ["wide"] },
    { notes: Array.from({ length: 6 }, (_, i) => tap(String(i), i)), keys: [0, 2, 5, 4, 1, 3],
      hits: ["0", "2", "5", "4", "1", "3"] },
    { notes: [wide, tap("prior", 1, 1, T - 95_000)], keys: [1], hits: ["prior"] },
    { notes: [wide, tap("prior", 1, 1, T - 100_001)], keys: [1], hits: ["wide"] },
  ])("stable ownership $keys → $hits", ({ notes, keys, hits }) => {
    const events = play(notes, keys.map((lane) => down(T, lane)));
    expect(events.filter((e) => e.grade !== "break").map((e) => e.target.noteId)).toEqual(hits);
    expect(events).toHaveLength(notes.length);
  });

  it("requires new downs, honors capture order, ignores repeats, and accepts secondary physical bindings", () => {
    const notes = [tap("a"), tap("b", 1, 1, T + 1)];
    for (const input of [[down(T - 300_000), down(T)], [up(), down(), down()], [down(), up(), down()],
      [down(), down(T, 1, "secondary")]]) {
      const hits = play(notes, input).filter((e) => e.grade === "exactPlus");
      const count = input[0].timeUs < T ? 0 : input[0].kind === "up" ? 1 : 2;
      expect(hits).toHaveLength(count);
    }
  });

  it("does not silently let a late input claim an expired earlier candidate", () => {
    const run = new PlaySession(compilePlayChart(chart(tap("a"), tap("b", 1, 1, T + 120_000))));
    run.push(down(T + 100_001));
    expect(run.finish().map((e) => [e.target.noteId, e.grade])).toEqual([["a", "break"], ["b", "exactPlus"]]);
  });

  it("matches a linear reference allocator on shuffled dense chords and overlapping spans", () => {
    const random = rng(0x91ab);
    for (let trial = 0; trial < 50; trial++) {
      const notes = Array.from({ length: 40 }, (_, i) => {
        const [start, span] = ranges[Math.floor(random() * ranges.length)];
        return tap(String(i), start, span, T + Math.floor(random() * 8) * 25_000);
      });
      const pending = [...notes].sort((a, b) => a.timeUs - b.timeUs);
      const inputs: PlayInput[] = [];
      const hits: string[] = [];
      for (let i = 0; i < 42; i++) {
        const time = T - 150_000 + Math.floor(i / 3) * 30_000;
        const lane = Math.floor(random() * 6);
        inputs.push(down(time, lane), up(time, lane));
        const index = pending.findIndex((n) => n.laneStart <= lane && lane < n.laneStart + n.laneSpan
          && n.timeUs - 150_000 <= time && time <= n.timeUs + 100_000);
        if (index >= 0) hits.push(pending.splice(index, 1)[0].id);
      }
      const events = play(notes, inputs);
      expect(events.filter((e) => e.code).map((e) => e.target.noteId)).toEqual(hits);
      expect(new Set(events.map((e) => e.target.noteId)).size).toBe(notes.length);
    }
  });
});

describe("sustains and shared coverage", () => {
  const plus = "exactPlus";
  const miss = "break";
  const h = hold("a", 1, 2);
  const cases: Array<[string, PlayInput[], Grade[]]> = [
    ["absent", [], [miss, miss, miss, miss, miss]],
    ["held", [down()], [plus, plus, plus, plus, plus]],
    ["held before window", [down(T - 300_000)], [miss, plus, plus, plus, plus]],
    ["preheld while head unresolved", [down(T - 300_000), up(T + 10_000), down(T + 20_000)], [plus, plus, plus, plus, plus]],
    ["preheld after missed head", [down(T - 300_000), up(T + 100_002), down(T + 100_003)], [miss, "near", plus, plus, plus]],
    ["bad then recover", [down(T - 130_000)], [miss, plus, plus, plus, plus]],
    ["late entry", [down(T + 150_000)], [miss, plus, plus, plus, plus]],
    ["early release", [down(), up(T + 120_000)], [plus, miss, miss, miss, miss]],
    ["one microsecond gap", [down(), up(T + 1), down(T + 2, 2)], [plus, "near", plus, plus, plus]],
    ["switch without gap", [down(), down(T + 1, 2), up(T + 2)], [plus, plus, plus, plus, plus]],
    ["overlap on one lane", [down(), down(T + 1, 1, "B"), up(T + 2)], [plus, plus, plus, plus, plus]],
    ["chord then release", [down(), down(T, 2), up(T + 1), up(T + 260_000, 2)],
      [plus, plus, miss, miss, miss]],
    ["switch in order", [down(), down(T + 1, 2), up(T + 1)], [plus, plus, plus, plus, plus]],
    ["switch in reverse", [down(), up(T + 1), down(T + 1, 2)], [plus, "near", plus, plus, plus]],
    ["no tail cap", [down(), up(T + 800_000), down(T + 900_000)], [plus, plus, plus, plus, plus]],
    ["break and rejoin", [down(), up(T + 50_000), down(T + 400_000)], [plus, miss, plus, plus, plus]],
    ["multiple interruptions", [down(), up(T + 50_000), down(T + 110_000), up(T + 440_000), down(T + 460_000)],
      [plus, "near", "near", plus, plus]],
    ["pulses", [down(), up(T + 1), down(T + 250_000), up(T + 250_001), down(T + 500_000),
      up(T + 500_001), down(T + 750_000), up(T + 750_001), down(T * 2)], [plus, "near", "near", "near", plus]],
    ["pause reset", [down(), { kind: "reset", timeUs: T + 1 }, down(T + 2)], [plus, plus, plus, plus, plus]],
  ];
  it.each(cases)("%s", (_, input, grades) => {
    const events = play([h], input).sort((a, b) => a.target.timeUs - b.target.timeUs);
    expect(events.map((e) => e.grade)).toEqual(grades);
  });

  it("can share a single held key across two holds but consumes only one head", () => {
    const events = play([h, hold("b", 2, 2)], [down(T, 2)]);
    expect(events.filter((e) => e.grade === miss).map((e) => [e.target.noteId, e.target.part])).toEqual([["b", "head"]]);
    expect(events.filter((e) => e.grade === plus)).toHaveLength(9);
  });

  it.each([100_001, 120_000, 149_999, 150_000, 150_001])(
    "a release %i µs before the tail cannot consume the early Bad window", (early) => {
      const tailUs = T + 250_000;
      const notes = [hold("tail", 1, 2, 250_000)];
      const earlier = [down(), up(tailUs - early)];
      const [head, missed] = play(notes, earlier);
      expect(head.grade).toBe(plus);
      expect(missed).toMatchObject({ grade: "break", reason: "released", decidedUs: tailUs + 100_001 });
      const regrip = play(notes, [...earlier, down(tailUs + 49_999, 2)]).at(-1)!;
      expect(regrip).toMatchObject({ grade: "exact", evidenceUs: tailUs + 49_999 });
      expect(regrip.errorUs).toBeUndefined();
    });

  it("works with a new tap within a wide hold and at its exact tail", () => {
    const events = play([h, tap("middle", 2, 2, T + 500_000), tap("end", 1, 1, 2 * T)],
      [down(), down(T + 500_000, 2), up(T + 900_000), down(T * 2)]);
    expect(events.map((e) => e.grade)).toEqual(Array(7).fill(plus));
    expect(events.at(-1)).toMatchObject({ target: { noteId: "end" }, combo: 7 });
  });

  it("does not mistake a practice cut for the true final sample", () => {
    const events = play([h], [down(), up(T + 1), down(T + 2)], { range: { startUs: T, endUs: T + 500_000 } });
    expect(events[1]).toMatchObject({ grade: "near", reason: "interrupted" });
    expect(events).toHaveLength(2);
  });

  it("gates sustain feedback on a processed head, including BREAK or a practice cut", () => {
    const run = new PlaySession(compilePlayChart(chart(h)));
    run.push(down(T - 300_000));
    run.advance(T + 100_000);
    expect(run.state.ground.holding(h)).toBe(true);
    expect(run.state.ground.sustaining(h)).toBe(false);
    run.advance(T + 100_001);
    expect(run.state.ground.sustaining(h)).toBe(true);
    const slice = new PlaySession(compilePlayChart(chart(h), { range: { startUs: T + 25_000, endUs: 2 * T } }));
    slice.push(down(T + 25_000, 2));
    slice.advance(T + 25_000);
    expect(slice.state.ground.sustaining(h)).toBe(true);
  });

  it.each([[999, plus], [1_000, plus], [1_001, "near"]] as const)(
    "tests the strict 50 ms interruption comparison at release +%i µs", (elapsed, grade) => {
      // One non-final sample at 30 ms, then an actual tail at 49 ms.
      const c = chart(hold("short", 1, 1, 49_000));
      c.baseTiming.bpmMicro = 2_000_000_000;
      const run = new PlaySession(compilePlayChart(c));
      run.feed([down(), up(T + elapsed), down(T + elapsed + 1)]);
      expect(run.finish().map((e) => e.grade)).toEqual([plus, grade, plus]);
    });

  it("uses the actual final sample offset even when the tail is omitted and the practice end cuts it off", () => {
    // The 1,999 µs residue never reaches the scoring path. 50 ms minus
    // the remaining head time at release is exactly on the exclusive bound.
    const c = chart(hold("short", 1, 1, 51_999));
    c.baseTiming.bpmMicro = 2_400_000_000;
    for (const endUs of [T + 30_000, T + 51_999, T + 52_000]) {
      const run = new PlaySession(compilePlayChart(c, { range: { startUs: T, endUs } }));
      run.feed([down(T - 1), up(T), down(T + 1)]);
      expect(run.finish()[1]).toMatchObject({ grade: plus, target: { part: "tick", timeUs: T + 25_000 } });
    }
  });
});
