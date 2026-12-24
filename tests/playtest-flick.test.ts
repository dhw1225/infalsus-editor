import { describe, expect, it } from "vitest";
import { compilePlayChart, PlaySession, SwipeHistory, traceFor, type Flick } from "../src/core/playtest";
import { chart, flick, move, play, segment, sky, T } from "./helpers/playtest";

describe("flick geometry and movement", () => {
  const target = compilePlayChart(chart(flick())).targets[0] as Flick;
  it.each([
    [300_000, 399_999, "outside"], [300_000, 400_000, "hit"], [300_000, 400_001, "hit"],
    [600_001, 610_000, "outside"], [600_000, 610_000, "hit"], [599_999, 610_000, "hit"],
    [400_000, 400_999, "no-motion"], [400_000, 401_000, "no-motion"], [400_000, 401_001, "hit"],
    [500_000, 500_000, "no-motion"], [500_000, 490_000, "direction"], [0, T, "hit"],
    [400_001, 505_000, "hit"], [700_000, 800_000, "outside"],
  ] as const)("checks the closed sweep %i → %i", (from, to, result) => {
    const history = new SwipeHistory(1);
    history.push(move(T, to, from));
    expect(history.match(target, T, to)).toBe(result);
  });
  for (const rate of [0.5, 1, 1.5, 2]) {
    it("keeps 50 ms of real movement at " + rate + "×", () => {
      const history = new SwipeHistory(rate);
      history.push(move(T, 900_000));
      const end = T + 50_000 * rate;
      expect(history.match(target, end - 1, 900_000)).toBe("hit");
      expect(history.match(target, end, 900_000)).toBe("hit");
      expect(history.match(target, end + 1, 900_000)).toBe("no-motion");
      expect(history.size).toBe(0);
    });
    it.each([49_999, 50_000, 50_001])("uses device intervals of %i µs across a mapping adjustment at " + rate + "×", (age) => {
      const history = new SwipeHistory(rate);
      const at = T + Math.round((age > 50_000 ? 49_000 : 51_000) * rate);
      history.push({ ...move(T, 500_600), deviceUs: 8 * T });
      history.push({ ...move(at, 501_200, 500_600), deviceUs: 8 * T + age });
      expect(history.match(target, at, 501_200)).toBe(age <= 50_000 ? "hit" : "no-motion");
      expect(history.size).toBe(age <= 50_000 ? 2 : 1);
    });
  }
  it("keeps an observed stationary cursor as the time reference, without crediting it as movement", () => {
    const history = new SwipeHistory(0.75);
    history.push({ ...move(T, 505_000), deviceUs: 9 * T });
    history.push({ ...move(T + 32_000, 505_000, 505_000), deviceUs: 9 * T + 40_000 });
    const copy = new SwipeHistory(0.75);
    copy.restore(history.snapshot());
    for (const data of [history, copy]) {
      expect(data.latestUs).toBe(T);
      expect(data.match(target, T + 39_500, 505_000)).toBe("hit");
      expect(data.match(target, T + 39_501, 505_000)).toBe("no-motion");
    }
  });
  it.each([49_999, 50_000, 50_001])(
    "does not let a chart-time probe permanently expire a %i µs device interval", (elapsed) => {
      const history = new SwipeHistory(1);
      history.push({ ...move(T - 51_000, 500_600), deviceUs: 8 * T });
      expect(history.origin(T, 500_600)).toBe(500_600);
      expect(history.size).toBe(0);
      expect(history.latestUs).toBeUndefined();
      const restored = new SwipeHistory(1);
      restored.restore(history.snapshot());
      for (const h of [history, restored]) {
        expect(h.size).toBe(0);
        expect(h.origin(T - 1_000, 500_600)).toBe(500_000);
        expect(h.origin(T, 500_600)).toBe(500_600);
        h.push({ ...move(T, 501_200, 500_600), deviceUs: 8 * T + elapsed });
        expect(h.match(target, T, 501_200)).toBe(elapsed <= 50_000 ? "hit" : "no-motion");
      }
    });
  it.each([0.5, 1, 1.5, 2])("keeps a Flick independent of a Field start or expired neighbour at %f×", (rate) => {
    const inputs = [
      { ...move(T - 51_000 * rate, 500_600), deviceUs: 8 * T },
      { ...move(T, 501_200, 500_600), deviceUs: 8 * T + 49_000 },
    ];
    const options = [[], [sky(segment())], [sky(segment("a", T - 1))],
      [flick("expired", "left", T - 200_001, 900_000, 30_000)]];
    for (const extra of options) {
      const compiled = compilePlayChart(chart(flick(), ...extra), { rate });
      const run = new PlaySession(compiled);
      run.feed(inputs);
      const all = run.finish();
      expect(all.find((e) => e.target.noteId === "f")).toMatchObject({ grade: "exactPlus", errorUs: 0 });
      const late = new PlaySession(compiled);
      late.push(inputs[0]);
      late.finish();
      late.push(inputs[1]);
      expect(late.finish()).toEqual(all);
    }
  });
  it("retains distinct samples sharing a quantized device timestamp in capture order", () => {
    const run = new PlaySession(compilePlayChart(chart(flick())));
    run.feed([500_400, 500_800, 501_200].map((x) => ({ ...move(T, x, x - 400), deviceUs: 2 * T })));
    expect(run.finish()[0]).toMatchObject({ grade: "exactPlus", errorUs: 0 });
  });
  it("combines very slow motion, trims old samples, and never borrows movement across reversals", () => {
    const history = new SwipeHistory(1);
    for (let i = 0; i < 2000; i++) history.push(move(T + i * 100, 500_002 + i * 2, 500_000 + i * 2));
    expect(history.size).toBe(501);
    expect(history.match(target, T + 199_900, 504_000)).toBe("hit");
    history.push(move(T + 199_901, 503_990, 504_000));
    expect(history.match(target, T + 199_901, 503_990)).toBe("no-motion");
    history.push(move(T + 199_902, 503_000, 503_990));
    expect(history.match(target, T + 199_902, 503_000)).toBe("no-motion");
    history.push(move(T + 199_903, 502_999, 503_000));
    expect(history.match(target, T + 199_903, 502_999)).toBe("direction");
  });
  it("matches swept notes at track edges without requiring a button", () => {
    const notes = [flick("a", "right", T, 5_000, 10_000), flick("b", "right", T, 995_000, 10_000)];
    const events = play(notes, [move(T - 300_000, 0), move(T, T, 0)]);
    expect(events.map((e) => e.grade)).toEqual(["exactPlus", "exactPlus"]);
  });
  it.each([["right", 100_000], ["left", 900_000]] as const)(
    "keeps the %s direction independent of the opposite half of SKY at %i", (direction, center) => {
      const note = flick("opposite", direction, T, center, 60_000);
      const sign = direction === "right" ? 1 : -1;
      const attempt = (delta: number) => play([note], [
        move(T - 500_000, center), move(T, center + delta, center),
      ])[0];
      expect(attempt(sign * 1_001)).toMatchObject({ grade: "exactPlus", errorUs: 0 });
      expect(attempt(-sign * 1_001)).toMatchObject({ grade: "break", reason: "direction" });
    });
  it("includes the earliest qualifying swipe at double speed and traces a rational closed boundary", () => {
    const run = new PlaySession(compilePlayChart(chart(flick("edge", "right", T, 70_000, 20_000)), { rate: 2 }));
    run.feed([move(T - 500_000, 0), move(T - 300_000, 60_000, 0)]);
    const [hit] = run.finish();
    expect(hit).toMatchObject({ grade: "near", errorUs: -300_000, evidenceUs: T - 200_000 });
    const points = traceFor(run, hit.target);
    expect(points.find((p) => p.inside)).toMatchObject({ timeUs: T - 300_000, x: 0.06 });
  });
});

describe("flick time and direction", () => {
  for (const sign of [-1, 1]) for (const limit of [50_000, 100_000, 200_000]) {
    it.each([-1, 0, 1])("isolates a single eligible sweep around " + sign * limit + " µs, delta %i", (d) => {
      const error = sign * (limit + d);
      // Immediate return trip removes history so it cannot promote an early grade.
      const inputs = [move(T + error, 800_000), move(T + error, 500_000, 800_000)];
      const [hit] = play([flick()], inputs);
      const distance = Math.abs(error);
      const grade = distance <= 50_000 ? "exactPlus" : distance <= 100_000 ? "exact" : distance <= 200_000 ? "near" : "break";
      expect(hit.grade).toBe(grade);
      expect(hit.errorUs).toBe(grade === "break" ? undefined : error);
      if (grade === "break") expect(hit.decidedUs).toBe(T + 200_001);
    });
  }

  it.each([
    [-250_001, "break"], [-250_000, "near"], [-150_001, "near"], [-150_000, "exact"],
    [-100_001, "exact"], [-100_000, "exactPlus"], [-50_000, "exactPlus"], [0, "exactPlus"],
  ] as const)("rechecks a still-valid early swipe from %i", (error, expected) => {
    const [hit] = play([flick()], [move(T + error, T)]);
    expect(hit.grade).toBe(expected);
    expect(hit.errorUs).toBe(expected === "break" ? undefined : error);
    expect(hit.decidedUs).toBeGreaterThan(T);
  });
  it("retains the early time of an improved sweep and does not fabricate an input at the probe", () => {
    const [hit] = play([flick()], [move(T - 99_000, 650_000)]);
    expect(hit).toMatchObject({ grade: "exactPlus", evidenceUs: T - 50_000, errorUs: -99_000, decidedUs: T + 1 });
  });
  it.each([
    [-60_000, 50_000, 50_000, "exactPlus"],
    [-60_000, 50_001, 50_001, "exact"],
    [-60_000, 80_000, 80_000, "exact"],
    [-60_000, 100_000, 100_000, "exact"],
    [-60_000, 100_001, -60_000, "exact"],
    [-160_000, 100_001, -160_000, "near"],
    [-160_000, 100_000, 100_000, "exact"],
    [-49_000, 1, -49_000, "exactPlus"],
  ] as const)("compares classes for isolated swipes at %i and %i µs", (early, late, errorUs, grade) => {
    const inputs = [move(T + early, 800_000), move(T + early, 500_000, 800_000), move(T + late, 800_000)];
    const [hit] = play([flick()], inputs);
    expect(hit).toMatchObject({ errorUs, grade });
  });
  it.each([-60_000, -160_000])("keeps the isolated early %i candidate provisional through late EXACT", (early) => {
    const run = new PlaySession(compilePlayChart(chart(flick())));
    run.feed([move(T + early, 800_000), move(T + early, 500_000, 800_000)]);
    expect(run.advance(T + 100_000)).toEqual([]);
    expect(run.advance(T + 100_001)[0]).toMatchObject({ evidenceUs: T + early, errorUs: early });
  });
  it("keeps an overshooting raw cursor separate from the clamped swipe end", () => {
    const run = new PlaySession(compilePlayChart(chart(flick("edge", "left", T, 100_000, 100_000))));
    run.feed([
      { kind: "move", timeUs: T - 300_000, x: 0, rawX: -20_000, dx: -520_000 },
      { kind: "move", timeUs: T, x: 0, rawX: -80_000, dx: -60_000 },
      { kind: "move", timeUs: T + 2, x: 10_000, dx: 90_000 },
    ]);
    run.advance(T);
    expect(run.state.rawX).toBe(-80_000);
    expect(run.state.x).toBe(0);
    expect(run.advance(T + 2)[0]).toMatchObject({ grade: "exactPlus", errorUs: 0 });
    expect(run.state.rawX).toBe(10_000);
  });
  it("distinguishes no motion, no intersection, and a wrong direction", () => {
    expect(play([flick()])[0].reason).toBe("no-motion");
    expect(play([flick()], [move(T, 200_000)])[0].reason).toBe("direction");
    expect(play([flick()], [move(T - 500_000, 0), move(T, 390_000, 0)])[0].reason).toBe("outside");
  });
  it("credits an earlier NEAR or a later return stroke, never an isolated wrong-way movement", () => {
    const wrong = move(T, 100_000);
    expect(play([flick()], [wrong])[0]).toMatchObject({ grade: "break", reason: "direction" });
    expect(play([flick()], [move(T - 180_000, 700_000), move(T, 100_000, 700_000)])[0])
      .toMatchObject({ grade: "near", errorUs: -180_000 });
    expect(play([flick()], [wrong, move(T + 115_000, 700_000, 100_000)])[0])
      .toMatchObject({ grade: "near", errorUs: 115_000 });
  });
  it("allows one sweep to be reused by coincident and consecutive flicks, including reversals", () => {
    const notes = [flick(), flick("same"), flick("next", "right", T + 70_000), flick("opposite", "left", T + 80_000)];
    const events = play(notes, [move(T, T), move(T + 45_000, 0, T)]);
    expect(events.map((e) => e.grade)).toEqual(Array(4).fill("exactPlus"));
    expect(events.map((e) => e.errorUs)).toEqual([0, 0, -70_000, -35_000]);
  });
  it("a reset clears swipe history even if the chart clock barely moves", () => {
    const notes = [flick()];
    const inputs = [move(T - 220_000, 800_000), { kind: "reset" as const, timeUs: T - 219_999 }];
    expect(play(notes, inputs)[0].grade).toBe("break");
  });
  it.each([1, 2, 4, 8, 16, 100])("resolves a fast crossing with %i samples and no render updates", (n) => {
    const session = new PlaySession(compilePlayChart(chart(flick(), sky(segment()))));
    const inputs = Array.from({ length: n + 1 }, (_, i) =>
      move(T - 20_000 + Math.round(20_000 * i / n), Math.round(T * i / n), Math.round(T * (i - 1) / n)));
    inputs[0] = move(inputs[0].timeUs, 0);
    session.feed([move(T + 50_000, 500_000, T), ...inputs.reverse()]);
    expect(session.finish().map((e) => e.grade)).toEqual(Array(5).fill("exactPlus"));
  });
});
