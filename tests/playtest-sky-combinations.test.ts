import { describe, expect, it } from "vitest";
import { compilePlayChart, PlaySession, replay, SwipeHistory, traceFor, type Flick, type PlayInput } from "../src/core/playtest";
import { chart, flick, move, play, point, rng, segment, settings, sky, T } from "./helpers/playtest";

describe("dense, non-consuming Flick sweeps", () => {
  for (const direction of ["left", "right"] as const) {
    const axis = (x: number) => direction === "right" ? x : T - x;
    const note = flick("target", direction, T, axis(250_000), 100_000);

    it("separates the last " + direction + " packet on the target from a later history probe", () => {
      const motions = [
        move(T - 500_000, axis(100_000)), move(T - 35_000, axis(350_000), axis(100_000)),
        move(T, axis(650_000), axis(350_000)),
      ];
      const [hit] = play([note], motions);
      expect(hit).toMatchObject({ grade: "exactPlus", errorUs: -35_000, evidenceUs: T, inputIndex: 1 });
    });

    it("keeps the " + direction + " crossing in the trace after an output-clock correction", () => {
      // Device gap 49 ms, mapped gap 70 ms. The contact precedes the
      // usual display window even though it is in the live history.
      const session = new PlaySession(compilePlayChart(chart(note)));
      session.feed([move(T - 500_000, axis(100_000)),
        { ...move(T - 270_000, axis(350_000), axis(100_000)), deviceUs: T - 249_000 },
        { ...move(T - 200_000, axis(650_000), axis(350_000)), deviceUs: T - 200_000 }]);
      const [event] = session.finish();
      expect(event).toMatchObject({ grade: "near", inputIndex: 1, evidenceUs: T - 200_000, errorUs: -270_000 });
      const trace = traceFor(session, event.target, event.evidenceUs, event.inputIndex);
      const i = trace.findIndex(p => p.inputIndex === event.inputIndex);
      expect(i).toBeGreaterThan(0);
      expect(trace[i - 1]).toMatchObject({ timeUs: T - 270_000, x: axis(100_000) / T });
      expect(trace[i]).toMatchObject({ timeUs: T - 270_000, x: axis(350_000) / T });
    });

    it("uses the departing packet at the closed " + direction + " boundary, even with fractional widths", () => {
      for (const [width, expected] of [[99_999, 1], [100_000, 2], [100_001, 2]]) {
        const [hit] = play([{ ...note, ...point(axis(250_000), width) }], [
          move(T - 500_000, axis(100_000)), move(T - 35_000, axis(300_000), axis(100_000)),
          move(T - 15_000, axis(320_000), axis(300_000)), move(T, axis(700_000), axis(320_000)),
        ]);
        expect(hit).toMatchObject({ inputIndex: expected, errorUs: expected === 1 ? -35_000 : -15_000 });
      }
    });

    it("attributes eight adjacent " + direction + " targets to their own crossing in a single pass", () => {
      const times = Array.from({ length: 8 }, (_, i) => T + i * 6_250);
      const notes = times.map((t, i) => flick(String(i), direction, t, axis(150_000 + i * 100_000), 40_000));
      const inputs = [move(T - 500_000, axis(100_000)), ...times.map((t, i) =>
        move(t - 35_000, axis(200_000 + i * 100_000), axis(100_000 + i * 100_000)))];
      const compiled = compilePlayChart(chart(...notes));
      const run = new PlaySession(compiled);
      run.feed(inputs);
      const hits = run.finish();
      expect(hits.map((e) => [e.target.noteId, e.grade, e.errorUs, e.evidenceUs, e.inputIndex])).toEqual(
        times.map((t, i) => [String(i), "exactPlus", -35_000, t, i + 1]));
      const late = new PlaySession(compiled);
      late.feed(inputs.filter((_, i) => i !== 4));
      late.finish();
      late.push(inputs[4]);
      expect(late.finish()).toEqual(hits);
      expect(replay(compiled, JSON.parse(JSON.stringify(late.recording(settings)))).finish()).toEqual(hits);
    });

    it("retains a small " + direction + " contact when only a later packet completes the travel threshold", () => {
      const inputs = [move(T - 500_000, axis(299_900)), move(T - 10_000, axis(300_400), axis(299_900)),
        move(T, axis(300_901), axis(300_400))];
      expect(play([note], inputs)[0]).toMatchObject({ grade: "exactPlus", errorUs: -10_000, evidenceUs: T, inputIndex: 1 });
      inputs[2] = move(T, axis(300_900), axis(300_400));
      expect(play([note], inputs)[0].grade).toBe("break");
    });
  }

  it("agrees with a reverse scan of 8 kHz packets across expiry, compaction and restoration", () => {
    const random = rng(923);
    for (const direction of ["left", "right"] as const) {
      const axis = (x: number) => direction === "right" ? x : T - x;
      const history = new SwipeHistory(1);
      const dx = Array.from({ length: 2_000 }, () => Math.floor(random() * 360) + 1);
      let x = 200_000;
      for (let i = 0; i < dx.length; i++) {
        const t = T + 125 * i;
        history.push(move(t, axis(x + dx[i]), axis(x)), i);
        x += dx[i];
        if (i < 400 || i % 5) continue;
        const distance = Math.floor(random() * 52_000);
        const center = axis(x - distance - 5_000);
        const target: Flick = { family: "flick", noteId: "f", part: "head", timeUs: t, index: 0,
          note: flick("f", direction, t, center, 10_000), left: center - 5_000, right: center + 5_000 };
        let k = i;
        let remaining = distance;
        while (k >= i - 400 && remaining > dx[k]) remaining -= dx[k--];
        if (i % 35 === 0) history.restore(history.snapshot());
        const actual = history.probe(target, t, axis(x));
        expect(typeof actual === "string" ? actual : actual.inputIndex).toBe(k < i - 400 ? "outside" : k);
      }
    }
  });

  it.each([1, 8_000, 31_250, 50_000, 62_500, 93_750])("handles 32 reversals at an interval of %i µs", (gap) => {
    const times = Array.from({ length: 32 }, (_, i) => T + i * gap);
    const notes = times.map((t, i) => flick(String(i), i % 2 ? "left" : "right", t));
    const inputs = times.map((t, i) => i % 2 ? move(t, 500_000, 501_001) : move(t, 501_001));
    const hits = play(notes, inputs);
    expect(hits.map((e) => [e.target.noteId, e.grade, e.errorUs, e.inputIndex])).toEqual(
      times.map((_, i) => [String(i), "exactPlus", 0, i]));
    const jitter = times.map((t, i) => i % 2 ? move(t, 500_000, 501_000) : move(t, 501_000));
    expect(play(notes, jitter).every((e) => e.reason === "no-motion")).toBe(true);
  });

  it("pins both directions to their actual packets when they share a timestamp", () => {
    const run = new PlaySession(compilePlayChart(chart(flick("r"), flick("l", "left"))));
    run.feed([move(T, 800_000), move(T, 200_000, 800_000)]);
    const hits = run.finish();
    expect(hits.map((e) => [e.grade, e.inputIndex])).toEqual([["exactPlus", 0], ["exactPlus", 1]]);
    for (const hit of hits) {
      const packet = traceFor(run, hit.target).find((p) => p.inputIndex === hit.inputIndex);
      expect(packet).toMatchObject({ timeUs: T, x: hit.target.noteId === "r" ? 0.8 : 0.2, inside: false });
    }
  });
});

describe("Flick only partly inside a Field", () => {
  const field = sky(segment("channel", T - 250_000, T + 750_000, point(500_000, 100_000)));
  for (const direction of ["right", "left"] as const) {
    const axis = (x: number) => direction === "right" ? x : T - x;
    const note = flick("brush", direction, T, axis(620_000), 200_000); // [52%, 72%], Field [45%, 55%]

    it.each([[519_999, "break"], [520_000, "exactPlus"], [520_001, "exactPlus"], [550_000, "exactPlus"],
      [570_000, "exactPlus"]] as const)("checks a short " + direction + " brush ending at %i", (x, expected) => {
      const hits = play([note, field], [move(T, axis(x))]);
      expect(hits.find((e) => e.target.family === "flick")?.grade).toBe(expected);
      expect(hits.filter((e) => e.target.family === "sky").map((e) => e.grade)).toEqual(Array(4).fill("exactPlus"));
    });

    it.each([149_999, 150_000, 150_001])("preserves the " + direction + " Flick but checks an excursion lasting %i µs", (duration) => {
      const run = new PlaySession(compilePlayChart(chart(field, note)));
      run.feed([move(T, axis(750_000)), move(T + duration, 500_000, axis(750_000))]);
      const events = run.finish();
      expect(events.find((e) => e.target.family === "flick")).toMatchObject({ grade: "exactPlus", errorUs: 0 });
      const ticks = events.filter((e) => e.target.family === "sky");
      const penalty = duration >= 150_000;
      expect(ticks.map((e) => e.grade)).toEqual(penalty
        ? ["exactPlus", "break", "break", "exactPlus"] : Array(4).fill("exactPlus"));
      const trace = traceFor(run, ticks[2].target);
      expect(trace.find((p) => p.forcedUs)?.timeUs).toBe(penalty ? T + 150_000 : undefined);
      expect(trace.find((p) => p.timeUs === T + 650_000)?.forcedUs ?? 0).toBe(0);
    });
  }

  it("charges repeated excursions without resetting on each successful return or reversal", () => {
    const notes = Array.from({ length: 10 }, (_, i) => flick(String(i), i % 2 ? "left" : "right", T + i * 40_000));
    const inputs: PlayInput[] = notes.map(({ timeUs }, i) => i % 2 ? move(timeUs, 500_000, 750_000) : move(timeUs, 750_000));
    const run = new PlaySession(compilePlayChart(chart(field, ...notes)));
    run.feed(inputs);
    const events = run.finish();
    expect(events.filter((e) => e.target.family === "flick").map((e) => e.grade)).toEqual(Array(10).fill("exactPlus"));
    const ticks = events.filter((e) => e.target.family === "sky");
    expect(ticks.map((e) => e.grade)).toEqual(Array(4).fill("exactPlus"));
    // 5 × (40 ms outside, 40 ms inside) takes the balance down from 300 ms to 100 ms.
    const at = traceFor(run, ticks[2].target).filter((p) => p.timeUs === T + 360_000).at(-1);
    expect(at).toMatchObject({ safeUs: 60_000, forcedUs: 0, inside: true, linked: true });
  });
});
