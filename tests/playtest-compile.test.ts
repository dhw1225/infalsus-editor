import { describe, expect, it } from "vitest";
import { noteSamples, rational, sustainTimes } from "../src/core";
import { compilePlayChart, fullRange, PlaySession } from "../src/core/playtest";
import { chart, down, flick, hold, play, segment, sky, T, tap } from "./helpers/playtest";

describe("compilation and practice boundaries", () => {
  it.each([
    [1, []], [1_000, []], [1_999, []], [2_000, [2_000]], [2_001, [2_001]],
    [249_999, [249_999]], [250_000, [250_000]], [251_000, [250_000]],
    [251_999, [250_000]], [252_000, [250_000, 252_000]], [252_001, [250_000, 252_001]],
  ] as const)("counts the exact Hold tail at duration %i", (duration, times) => {
    const h = hold("h", 1, 1, duration);
    const events = play([h], [down()]);
    expect(events.map((e) => e.target.timeUs)).toEqual([T, ...times.map((t) => T + t)]);
    expect(events.map((e) => e.grade)).toEqual(Array(times.length + 1).fill("exactPlus"));
    expect(events.filter((e) => e.target.part === "head")).toHaveLength(1);
    expect(events.filter((e) => e.target.family === "hold" && e.target.terminal)).toHaveLength(times.length ? 1 : 0);
  });

  it.each([249_989_999, 249_990_000, 249_990_001, 120_250_000, 166_666_667, 173_123_456])(
    "compiles cumulative timestamps without rounding drift at %i micro-BPM", (bpmMicro) => {
      const note = hold("h", 1, 2, 60 * T);
      const c = chart(note);
      c.baseTiming.bpmMicro = bpmMicro;
      const expected = (bpmMicro < 249_990_000 ? 30e12 : 60e12) / bpmMicro;
      const times = compilePlayChart(c).targets.map((target) => target.timeUs);
      expect(times[1] - T).toBe(Math.round(expected));
      expect(times[201] - T).toBe(Math.round(expected * 201));
      expect(times).toEqual(noteSamples(note, c).map((s) => s.timeUs));
    });

  it("tests the unrounded remainder rather than a rounded interval", () => {
    const range = { startUs: 0, endUs: T };
    // 120.01 BPM gives 249979.1684 µs, so 251979 leaves 1999.8316 µs.
    const one = sustainTimes(0, 251_979, 120_010_000, range);
    expect(one).toEqual([{ timeUs: 249_979, terminal: true }]);
    const two = sustainTimes(0, 251_980, 120_010_000, range);
    expect(two).toEqual([{ timeUs: 249_979, terminal: false }, { timeUs: 251_980, terminal: true }]);
  });

  it("reads the BPM at each original start, ignoring later tempo, metre and speed changes", () => {
    const c = chart(hold(), sky(segment("a", T, T + 500_000), segment("b", T + 500_000, T * 2)));
    const beats = rational(7, 2);
    c.events = [
      { id: "c", timeUs: T + 500_001, type: "tempo", bpmMicro: 80_000_000, beats },
      { id: "a", timeUs: T + 1, type: "tempo", bpmMicro: 300_000_000, beats },
      { id: "b", timeUs: T + 500_000, type: "tempo", bpmMicro: 240_000_000, beats },
      { id: "s", type: "scroll-speed", timeUs: T + 250_000, multiplierMicro: 3_000_000 },
    ];
    const range = { startUs: T + 420_000, endUs: 2 * T };
    const compiled = compilePlayChart(c, { range, mode: "auto" });
    expect(compiled.targets.map((t) => [t.family, t.timeUs - T])).toEqual([
      ["hold", 500_000], ["hold", 750_000],
      ["sky", 500_000], ["sky", 625_000], ["sky", 750_000], ["sky", 875_000],
    ]);
    expect(new PlaySession(compiled).finish()).toHaveLength(6);
  });

  it("uses half-open ranges, full head windows and original non-clipped ticks", () => {
    const notes = [tap("before", 1, 1, T - 1), tap("start"), tap("end", 1, 1, 2 * T), flick("late", "left", 2 * T - 1)];
    const range = { startUs: T, endUs: 2 * T };
    const events = play(notes, [down(T - 50_000)], { range });
    expect(events.map((e) => [e.target.noteId, e.grade, e.decidedUs])).toEqual([
      ["start", "exact", T - 50_000], ["late", "break", 2 * T + 200_000],
    ]);
    const mid = play([hold("h", 1, 1, 3 * T, 0)], [down(T)], { range });
    expect(mid.map((e) => e.grade)).toEqual(Array(4).fill("exactPlus"));
    expect(mid.every((e) => e.target.part === "tick")).toBe(true);
  });
  it("keeps negative preroll targets, outlasting audio, silent charts, and a bounded range of a huge hold", () => {
    const c = chart(tap("negative", 1, 1, -T), hold());
    expect(fullRange(c, 0)).toEqual({ startUs: -T, endUs: 2 * T + 1 });
    expect(fullRange(c, 4 * T).endUs).toBe(4 * T);
    expect(new PlaySession(compilePlayChart(chart())).finish()).toEqual([]);
    const range = { startUs: 1_000_000 * T, endUs: 1_000_001 * T };
    expect(sustainTimes(0, 1_000_002 * T, 120_000_000, range)).toHaveLength(4);
  });

  it("refuses invalid durations, time, rate and lane input and retains unknown native rows", () => {
    expect(() => compilePlayChart(chart(tap("t", 6)))).toThrow(/六轨/);
    expect(() => compilePlayChart(chart(hold("h", 1, 1, 0)))).toThrow(/时长/);
    expect(() => compilePlayChart(chart(), { rate: 0 })).toThrow(/倍率/);
    expect(() => compilePlayChart(chart(), { range: { startUs: 0, endUs: 0 } })).toThrow(/起止/);
    expect(() => compilePlayChart(chart(tap("bad", 1, 1, 0.4)))).toThrow(/整数/);
    expect(() => sustainTimes(0, T, Number.MAX_SAFE_INTEGER, { startUs: 0, endUs: 1 })).toThrow(/微秒/);
    const c = chart(tap());
    c.native = { unknownLines: ["unknown()"] };
    const saved = structuredClone(c);
    const compiled = compilePlayChart(c);
    expect(compiled.warnings).toHaveLength(1);
    new PlaySession(compiled).finish();
    expect(c).toEqual(saved);
  });
});
