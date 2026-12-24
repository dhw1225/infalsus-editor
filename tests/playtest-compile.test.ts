import { describe, expect, it } from "vitest";
import { chartHitSoundEvents, noteSamples, parseNativeChart, rational, sustainTimes } from "../src/core";
import { compilePlayChart, fullRange, playWarnings, PlaySession } from "../src/core/playtest";
import { chart, down, flick, hold, move, play, segment, sky, T, tap } from "./helpers/playtest";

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

  it("distinguishes editor markers, preview attack loops and playable scoring targets", () => {
    const field = sky(segment("a"), segment("b"));
    const h = hold();
    const c = chart(h, field);
    const preview = chartHitSoundEvents(c);
    const markers = noteSamples(field, c);
    const events = new PlaySession(compilePlayChart(c)).finish();
    const skyEvents = events.filter((e) => e.target.family === "sky");
    expect(markers).toHaveLength(4);
    expect(preview.filter((e) => e.kind === "tick" && e.noteId === field.id).map((e) => e.timeUs))
      .toEqual(markers.map((m) => m.timeUs));
    expect(preview.filter((e) => e.timeUs === T).map((e) => e.kind).sort()).toEqual(["floor", "hold", "sky", "sky-area"]);
    expect(skyEvents).toHaveLength(8);
    expect(skyEvents.every((e) => e.target.part !== "head")).toBe(true);
    expect(events.filter((e) => e.target.noteId === h.id).map((e) => e.grade)).toEqual(Array(5).fill("break"));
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
    expect(() => compilePlayChart(chart(tap("t", 0, 1.5)))).toThrow(/六轨/);
    expect(() => compilePlayChart(chart(tap("t", 1.4, 1)))).toThrow(/六轨/);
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

  it.each([0, 5])("selects only the physical side plane %i for malformed native widths", (side) => {
    const { chart: c } = parseNativeChart([
      "chart(120,4)", `tap(1000,4,${side})`, `hold(2000,${side},3,250)`, "futureNote(22)",
    ].join("\n"));
    const before = structuredClone(c);
    const compiled = compilePlayChart(c);
    expect(compiled.warnings).toEqual([expect.stringContaining("未知"), expect.stringContaining("2 个侧轨")]);
    for (let lane = 0; lane < 6; lane++) {
      const run = new PlaySession(compiled);
      run.feed([down(T, lane), down(2 * T, lane, "alternate")]);
      const events = run.finish();
      expect(events.map((e) => e.grade)).toEqual(Array(3).fill(lane === side ? "exactPlus" : "break"));
      expect(events.map((e) => e.target.noteId)).toEqual([c.notes[0].id, c.notes[1].id, c.notes[1].id]);
    }
    expect(c).toEqual(before);
  });

  it.each([0, 1])("preserves reflected central notes crossing into side lane at %i", (lane) => {
    const reflected = chart(tap("wide", 0, 2), hold("long", 0, 2, 250_000, 2 * T));
    const before = structuredClone(reflected);
    const compiled = compilePlayChart(reflected, { mirror: true });
    expect(compiled.warnings).toEqual([expect.stringContaining("2 个中央宽键延伸到左侧轨")]);
    const run = new PlaySession(compiled);
    run.feed([down(T, lane), down(2 * T, lane, "alternate")]);
    expect(run.finish().map((e) => e.grade)).toEqual(["exactPlus", "exactPlus", "exactPlus"]);
    expect(compiled.lanes[1].map((target) => target.noteId)).toEqual(["wide", "long"]);
    expect(compiled.lanes[2]).toHaveLength(0);
    expect(compilePlayChart(reflected).lanes[1]).toHaveLength(0);
    expect(reflected).toEqual(before);
  });

  it("reports only affected playable rows in a practice slice, keeping unsupported native data intact", () => {
    const { chart: c } = parseNativeChart([
      "chart(120,4)", "hold(500,0,2,500)", "tap(1000,2,4)", "flick(1000,5,10,2,8)",
      "flick(1500,5,10,2,2)", "flick(2000,5,10,2,4)", "flick(3000,5,10,2,16)", "futureRule(77)",
    ].join("\n"));
    const saved = structuredClone(c);
    expect(playWarnings(c)).toEqual([expect.stringContaining("未知"), expect.stringContaining("1 个侧轨"),
      expect.stringContaining("1 个中央"), expect.stringContaining("2 个 Flick")]);
    const range = { startUs: T, endUs: T + 500_000 };
    const expected = playWarnings(c, range);
    expect(expected.at(-1)).toContain("1 个 Flick");
    const compiled = compilePlayChart(c, { range });
    expect(compiled.warnings).toEqual(expected);
    const run = new PlaySession(compiled);
    run.feed([down(T, 0), down(T, 5), move(T, 600_000)]);
    expect(run.finish().map((e) => e.grade)).toEqual(Array(3).fill("exactPlus"));
    expect(playWarnings(c, { startUs: 2 * T, endUs: 4 * T })).toEqual([expect.stringContaining("未知")]);
    expect(c).toEqual(saved);
    const revised = chart({ ...flick("fixed", "left"), nativeCode: 2 });
    expect(playWarnings(revised)).toEqual([]);
  });

  it("does not reject a practice slice for a malformed span outside it", () => {
    const c = chart(tap("outside", 3, 7, 0), tap("inside"));
    expect(() => compilePlayChart(c)).toThrow(/六轨/);
    const range = { startUs: T, endUs: 2 * T };
    expect(compilePlayChart(c, { range }).targets.map((t) => t.noteId)).toEqual(["inside"]);
  });

  it("keeps rejected native headers and incomplete inputs out of the compiled target stream", () => {
    const { chart: c, warnings } = parseNativeChart([
      "chart(120,4)", "chart(240,0)", "tap(1000,1,)", "hold(1000,1,1,500)", "tap(,1,1)",
    ].join("\n"));
    expect(warnings).toHaveLength(3);
    const compiled = compilePlayChart(c);
    expect(compiled.warnings).toEqual([expect.stringContaining("未知")]);
    expect(compiled.targets.map((t) => [t.family, t.timeUs])).toEqual([
      ["hold", T], ["hold", T + 250_000], ["hold", T + 500_000],
    ]);
  });

  it("preserves native row and segment identity across mixed BPM, parallel samples and overlapping ground heads", () => {
    const { chart: c, warnings } = parseNativeChart([
      "chart(120,4)", "tap(1000,2,1)", "hold(1000,2,2,500)", "bpm(1250,240,3.5)",
      "skyarea(1000,5,10,2,5,10,2,0,0,250,7)", "skyarea(1250,5,10,2,5,10,2,1,2,250,7)",
    ].join("\n"));
    expect(warnings).toEqual([]);
    const [a, b, s] = c.notes;
    if (s.type !== "field") throw new Error("Expected a grouped SKY field");
    const run = new PlaySession(compilePlayChart(c));
    run.feed([down(T, 2), down(T, 3)]);
    const events = run.finish();
    expect(events.map((e) => e.grade)).toEqual(Array(7).fill("exactPlus"));
    expect(events.filter((e) => e.target.part === "head").map((e) => e.target.noteId)).toEqual([a.id, b.id]);
    expect(events.flatMap(({ target: t }) => t.family === "sky" ? [[t.timeUs, t.noteId, t.span.segment.id]] : []))
      .toEqual([[1_250_000, s.id, s.segments[0].id], [1_375_000, s.id, s.segments[1].id], [1_500_000, s.id, s.segments[1].id]]);
  });
});
