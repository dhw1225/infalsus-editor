import { describe, expect, it } from "vitest";
import type { NoteV1 } from "../src/core";
import {
  analyze, automatic, calibrate, compilePlayChart, DEMO_RULES, deviceIntervals, MODES, PACE_LIMIT, PLAYTEST_RULES,
  PlaySession, pointerIntervals, rank, replay, Score, traceFor, type Family, type Grade, type PlayInput,
} from "../src/core/playtest";
import { chart, down, flick, hold, move, point, rng, segment, settings, sky, T, tap, up } from "./helpers/playtest";

function denseRun() {
  const rand = rng(0xc011ab);
  const notes: NoteV1[] = [];
  const inputs: PlayInput[] = [];
  for (let i = 0; i < 100; i++) {
    const t = i * 50_000;
    const lane = 1 + Math.floor(rand() * 3);
    const a = t + Math.floor((rand() - 0.55) * 210_000);
    if (i % 4 === 0) notes.push(hold("h" + i, lane, 2, 668_123, t));
    else notes.push(tap("t" + i, lane, 1, t));
    if (i % 3 === 0) notes.push(flick("f" + i, i % 2 ? "left" : "right", t));
    inputs.push(down(a, lane), up(a + Math.floor(rand() * 240_000), lane));
    if (i % 10 === 0) notes.push(sky(segment("a" + i, t, t + 500_000, point(300_000), point(700_000))));
  }
  let x = T / 2;
  for (let timeUs = 0; timeUs < 5 * T; timeUs += 1_000) {
    const next = Math.round(T * (0.5 + Math.sin(timeUs / 80_000) * (rand() * 0.04 + 0.4)));
    inputs.push(move(timeUs, next, x));
    x = next;
  }
  inputs.push({ kind: "reset", timeUs: 2_400_000 });
  inputs.sort((a, b) => a.timeUs - b.timeUs);
  const compiled = compilePlayChart(chart(...notes), { rate: 0.75 });
  const session = new PlaySession(compiled);
  session.feed(inputs);
  session.finish();
  return { compiled, session, inputs };
}

function digest(s: PlaySession) {
  const { state: e } = s;
  return {
    events: e.events.map(({ target, ...j }) => ({ target: target.index, id: target.noteId,
      segment: target.family === "sky" ? target.span.segment.id : undefined, ...j })),
    score: { ...e.score, accuracy: e.score.accuracy, completion: e.score.completion, result: e.score.resultPoints },
    safety: [...e.skySeeds.values()],
    active: [...e.sky].map(([span, track]) => [span.segment.id, track.at(s.timeUs, e.x)]),
    holds: [...e.ground.active].map((h) => [h.id, e.ground.sustaining(h)]),
    held: [...e.ground.held], x: e.x, rawX: e.rawX, pending: s.pending, swipe: e.motion.snapshot(),
    hidden: [...e.hiddenHeads], step: e.step, input: e.input,
    errors: analyze(e.events).stats,
  };
}

describe("frame independent evaluation and input recording", () => {
  const { compiled, session, inputs } = denseRun();
  const expected = digest(session);
  it.each([30, 60, 90, 120, 144, 165, 240, "random", "50 ms", "100 ms", "200 ms", "2000 ms"] as const)(
    "matches every one-shot decision, safety and combo at %s", (fps) => {
      const rand = rng(10911);
      const run = new PlaySession(compiled);
      let index = 0;
      let t = -300_000;
      let stall = typeof fps === "string" && fps !== "random" ? parseInt(fps) * 1_000 : 0;
      while (t < compiled.finishUs) {
        t += typeof fps === "number" ? Math.round(T / fps) : Math.floor(rand() * 34_000) + 100;
        if (stall && t > T) { t += stall; stall = 0; }
        while (inputs[index]?.timeUs <= t) run.push(inputs[index++]);
        run.advance(t);
        for (const a of run.state.sky.values()) a.at(t, run.state.x);
      }
      expect(run.revisions).toBe(0);
      expect(digest(run)).toEqual(expected);
      expect(run.finish()).toHaveLength(compiled.targets.length);
    });

  it.each(["relative", "absolute"] as const)("repairs pending %s packets before a key, recording, or pause without reordering ties", basis => {
    const session = new PlaySession(compilePlayChart(chart(flick("r"), flick("l", "left"), tap())));
    // Original delivery positions are 60%, 55%, 62%, 59% and 56%.
    // Insert a late time, extend beyond the original suffix, then insert
    // again. This produces two different chronological paths.
    session.push(move(T, 600_000), basis);
    session.push(move(T - 10, 550_000, 600_000), basis);
    session.push(move(T + 2, 620_000, 550_000), basis);
    session.push(move(T, 590_000, 620_000), basis);
    session.push(move(T - 20, 560_000, 590_000), basis);
    expect(session.pending).toBe(5);
    session.push(down(T));
    const log = session.recording(settings);
    expect(log.inputs.map(i => i.timeUs - T)).toEqual([-20, -10, 0, 0, 0, 2]);
    expect(log.inputs.map(i => i.kind === "move" ? i.x : i.kind)).toEqual(basis === "relative"
      ? [470_000, 420_000, 520_000, 490_000, "down", 560_000]
      : [560_000, 550_000, 600_000, 590_000, "down", 620_000]);
    const before = structuredClone(log.inputs);
    session.push(move(T + 1, 500_000, 560_000), basis);
    const corrected = session.recording(settings);
    expect(corrected.inputs[5]).toMatchObject({ timeUs: T + 1, x: basis === "relative" ? 430_000 : 500_000 });
    expect(corrected.inputs[6]).toMatchObject({ timeUs: T + 2, x: basis === "relative" ? 500_000 : 620_000 });
    expect(log.inputs).toEqual(before);
    session.push({ kind: "reset", timeUs: T + 3 });
    session.push({ kind: "prime", keys: [], x: 250_000, timeUs: T + 4 });
    session.push(move(T + 9, 320_000, 250_000), basis);
    session.push(move(T + 8, 270_000, 320_000), basis);
    const final = session.recording(settings);
    expect(final.inputs.at(-1)).toMatchObject({ timeUs: T + 9, x: basis === "relative" ? 270_000 : 320_000 });
    expect(session.finish()).toEqual(replay(session.chart, final).finish());
    expect(session.pending).toBe(0);
  });

  it("touches an existing relative displacement only once per pending batch", () => {
    const run = new PlaySession(compilePlayChart(chart(flick())));
    let reads = 0;
    const measured = { ...move(T, 600_000), get dx() { reads++; return 100_000; } };
    run.push(measured, "relative");
    reads = 0;
    for (let i = 0; i < 1_600; i++) {
      run.push(move(T - 200_000 + i * 125, 600_001 + i, 600_000 + i), "relative");
    }
    expect(reads).toBe(0);
    expect(run.pending).toBe(1_601);
    run.advance(T);
    expect(run.state.x).toBe(601_600);
    // One origin read and one displacement read. No repeated suffix scan.
    expect(reads).toBe(2);
    expect(run.finish()[0]).toMatchObject({ grade: "exactPlus", inputIndex: 1_600 });
  });

  it("bounds corrected relative travel at a pause without mutating a captured recording", () => {
    const run = new PlaySession(compilePlayChart(chart(flick(), sky(segment()))));
    run.push({ kind: "move", timeUs: T, x: T, rawX: 1_250_000, dx: 750_000 }, "relative");
    run.feed([{ kind: "reset", timeUs: T + 1 }, { kind: "prime", timeUs: T + 1, x: 250_000, keys: [] },
      move(T + 2, 300_000, 250_000)]);
    run.advance(T + 1000);
    const before = run.recording(settings);
    const preserved = structuredClone(before.inputs);
    run.push({ kind: "move", timeUs: T - 1, x: 850_000, dx: -400_000 }, "relative");
    run.advance(T + 1000);
    expect(run.inputs.slice(0, 2)).toEqual([move(T - 1, 100_000), move(T, 850_000, 100_000)]);
    expect(run.inputs.slice(2)).toEqual(preserved.slice(1));
    expect(run.state.x).toBe(300_000);
    expect(before.inputs).toEqual(preserved);
  });

  it("replays captured physical inputs, recovers from late batches and supports a backwards analysis seek", () => {
    const recording = session.recording(settings);
    expect(recording.settings.rate).toBe(0.75);
    const run = replay(compiled, structuredClone(recording));
    run.finish();
    expect(digest(run)).toEqual(expected);
    run.advance(T);
    expect(run.state.events.length).toBeLessThan(compiled.targets.length);
    run.finish();
    expect(digest(run)).toEqual(expected);
    const late = new PlaySession(compiled);
    late.feed(inputs.slice(200));
    late.advance(3 * T);
    late.feed(inputs.slice(0, 200));
    late.finish();
    expect(late.revisions).toBe(1);
    expect(digest(late)).toEqual(expected);
    for (const bad of [{ chartId: "other" }, { rules: "old" }, { range: { startUs: 11, endUs: T } }]) {
      expect(() => replay(compiled, { ...recording, ...bad })).toThrow(/不匹配/);
    }
  });

  it("checks the actual compiled orientation and rule version before replaying", () => {
    const source = chart(tap("a"), tap("b", 2), tap("c", 3));
    const retail = compilePlayChart(source);
    const demo = compilePlayChart(source, { rules: DEMO_RULES });
    const reflected = compilePlayChart(source, { mirror: true });
    expect(retail.rules).toBe(PLAYTEST_RULES);
    expect(retail.rules).not.toBe(DEMO_RULES);
    expect(() => compilePlayChart(source, { rules: "future" as typeof PLAYTEST_RULES })).toThrow(/规则/);
    for (const compiled of [retail, demo, reflected]) {
      const run = new PlaySession(compiled);
      run.push(down());
      run.finish();
      const recording = run.recording({ ...settings, mirror: !compiled.mirror });
      expect(recording.rules).toBe(compiled.rules);
      expect(recording.settings.mirror).toBe(compiled.mirror);
      for (const other of [retail, demo, reflected]) {
        if (compiled === other) expect(replay(other, recording).finish()).toEqual(run.state.events);
        else expect(() => replay(other, recording)).toThrow(/不匹配/);
      }
      if (!compiled.mirror) {
        delete recording.settings.mirror;
        expect(replay(compiled, recording).finish()).toEqual(run.state.events);
      }
      expect(run.state.score.resultPoints).toBe(compiled === demo ? 33_333_334 : 33_333_335);
    }
  });

  it("corrects a delivered miss using the original timestamp and maintains stable equal timestamps", () => {
    const run = new PlaySession(compilePlayChart(chart(tap(), tap("b", 1, 1, T + 2))));
    run.finish();
    expect(run.state.score.counts.break).toBe(2);
    run.feed([down(T), up(T), down(T)]);
    run.finish();
    expect(run.state.score.counts.exactPlus).toBe(2);
    expect(run.inputs.map((e) => e.kind)).toEqual(["down", "up", "down"]);
    expect(() => run.push(down(0.5))).toThrow(/整数/);
    expect(() => run.push(move(0, -1))).toThrow(/鼠标/);
    expect(() => run.push(up(T, 6))).toThrow(/轨道/);
  });

  it.each(["chart only", "device", "mixed"] as const)("matches fresh %s timing after each delayed batch and seek", (clock) => {
    const random = rng(0xdee1);
    const source = inputs.map((input, i) => {
      if (input.kind !== "move" || clock === "chart only" || (clock === "mixed" && i % 7 === 0)) return input;
      const deviceUs = Math.round(input.timeUs / compiled.rate + 8 * T + 600 * Math.sin(input.timeUs / 80_000));
      return { ...input, deviceUs };
    });
    const canonical = new PlaySession(compiled);
    canonical.feed(source);
    canonical.finish();
    const packets = source.map((input, i) => ({
      input,
      delivered: input.timeUs + (i % 1109 === 0 ? 1_200_000 : Math.floor(random() * 200_000)),
    })).sort((a, b) => a.delivered - b.delivered);
    const run = new PlaySession(compiled);
    let next = 0;
    const compare = (time: number) => {
      run.advance(time);
      const fresh = new PlaySession(compiled);
      fresh.feed(run.inputs);
      fresh.advance(time);
      expect(digest(run)).toEqual(digest(fresh));
    };
    for (let time = 0; next < packets.length; time += 123_457) {
      while (packets[next]?.delivered <= time) run.push(packets[next++].input);
      compare(time);
      if (time > T && random() < 0.14) compare(time - Math.floor(random() * T));
    }
    expect(run.revisions).toBeGreaterThan(30);
    compare(compiled.finishUs);
    expect(digest(run)).toEqual(digest(canonical));
  });

  it("keeps a verified prefix, reissues only corrected BREAK hits, and leaves earlier results intact", () => {
    const run = new PlaySession(compilePlayChart(chart(tap("first"), tap("missing", 2, 1, T + 200_000),
      tap("last", 3, 1, T + 250_000))));
    run.feed([down(), down(T + 250_000, 3)]);
    const original = run.finish();
    expect(original.map((e) => e.grade)).toEqual(["exactPlus", "exactPlus", "break"]);
    run.push(down(T + 200_000, 2));
    const corrected = run.advance(run.chart.finishUs);
    expect(corrected.map((e) => e.target.noteId)).toEqual(["missing"]);
    expect(run.state.events[0]).toBe(original[0]);
    expect(run.state.events.map((e) => e.combo)).toEqual([1, 2, 3]);
    expect(original.map((e) => e.combo)).toEqual([1, 2, 0]);
    run.push(move(T + 180_000, 777_000));
    expect(run.advance(run.chart.finishUs)).toEqual([]);
    expect(run.state.score.counts.exactPlus).toBe(3);
  });

  it("appends same-microsecond chords directly unless a post-input step has observed the instant", () => {
    const c = compilePlayChart(chart(tap("a"), tap("b", 2), sky(segment("s", T, T + 100_000))));
    const run = new PlaySession(c);
    run.feed([move(T - 300_000, 0), down()]);
    expect(run.advance(T)[0].target.noteId).toBe("a");
    run.push(down(T, 2));
    expect(run.advance(T)[0].target.noteId).toBe("b");
    expect(run.revisions).toBe(0);
    expect(run.advance(T + 100_000)[0]).toMatchObject({ grade: "break", reason: "unlinked" });
    run.push(move(T + 100_000, 500_000, 0));
    expect(run.advance(T + 100_000)[0]).toMatchObject({ grade: "exactPlus", combo: 3 });
    expect(run.revisions).toBe(1);
    expect(run.state.sky.size).toBe(0);
  });

  it("resumes sustained controls without adding attacks or interpreting a reset as a swipe", () => {
    const c = compilePlayChart(chart(hold(), tap("coincident", 2, 1, T + 250_000),
      flick("f", "left", T + 250_000), sky(segment("s", T + 100_000, T + 250_000, point(100_000)))));
    const run = new PlaySession(c);
    const timeUs = T + 250_000;
    run.feed([down(), { kind: "reset", timeUs: timeUs - 35_000 }, {
      kind: "prime", timeUs: timeUs - 1, x: 100_000,
      keys: [{ code: "a", lane: 1 }, { code: "a2", lane: 1 }, { code: "s", lane: 2 }],
    }, up(timeUs, 1, "a")]);
    run.advance(timeUs);
    expect(run.state.ground.held[1]).toBe(1);
    expect(run.state.rawX).toBe(100_000);
    expect(run.state.motion.size).toBe(0);
    const events = run.finish();
    expect(events.filter((e) => e.grade === "break").map((e) => e.reason)).toEqual(["unplayed", "no-motion"]);
    expect(events.filter((e) => e.grade === "exactPlus")).toHaveLength(6);
    const skyEvent = events.find((e) => e.target.family === "sky")!;
    expect(traceFor(run, skyEvent.target).at(-1)).toMatchObject({ x: 0.1, linked: true, safeUs: 3 });
    const copy = replay(c, structuredClone(run.recording(settings)));
    copy.finish();
    expect(digest(copy)).toEqual(digest(run));
  });

  it("rejects invalid resume keys and raw coordinates and isolates diagnostics on resume", () => {
    const run = new PlaySession(compilePlayChart(chart(tap())));
    const prime = { kind: "prime" as const, timeUs: T + 1, x: 500_000, keys: [] };
    const key = { code: "A", lane: 1 };
    for (const keys of [[key, key], [key, { ...key, lane: 2 }], [{ ...key, lane: 8 }], [{ ...key, code: "" }]]) {
      expect(() => run.push({ ...prime, keys })).toThrow(/恢复/);
    }
    expect(() => run.push({ ...prime, x: -1 })).toThrow(/鼠标/);
    expect(() => run.push({ ...move(T, 0), deviceUs: 3.5 })).toThrow(/鼠标/);
    for (const invalid of [NaN, Infinity, 0.1, -500_000_001, 500_000_000]) {
      expect(() => run.push({ ...move(T, 0), startResidue: invalid })).toThrow(/鼠标/);
      expect(() => run.push({ ...move(T, 0), endResidue: invalid })).toThrow(/鼠标/);
    }
    for (const rawX of [NaN, Infinity, 0.1]) expect(() => run.push({ ...move(T, 0), rawX })).toThrow(/鼠标/);
    const inputs = [move(T, 0), prime, { ...move(T + 3, 0), deviceUs: 8 * T },
      { ...move(T + 5, 0), deviceUs: 8 * T + 1_000 }];
    expect(pointerIntervals(inputs, 1)).toMatchObject({ size: 1, idle: 0, maxUs: 1_000 });
  });

  it.each([false, true])("corrects a late count-in packet in place after dispatch = %s", (processed) => {
    const c = compilePlayChart(chart(tap("first", 0, 1, 0), tap("live"), hold("resumed", 2, 1, T, T - 250_000)));
    const run = new PlaySession(c);
    const prime = { kind: "prime" as const, keys: [], x: 500_000, timeUs: T };
    const corrected = { ...prime, x: 200_000, keys: [{ lane: 2, code: "K2" }] };
    run.feed([down(0, 0), { kind: "reset", timeUs: T }, prime, down(T)]);
    if (processed) run.advance(T);
    expect(() => run.replacePrime(prime, { ...corrected, timeUs: T + 1 })).toThrow(/时间戳/);
    run.replacePrime({ ...prime }, corrected);
    expect(run.inputs[2]).toBe(prime);
    run.replacePrime(prime, corrected);
    run.advance(T);
    expect(run.inputs[2]).toBe(corrected);
    expect(run.revisions).toBe(processed ? 1 : 0);
    expect(run.state.x).toBe(200_000);
    expect(run.state.ground.held.slice(1, 3)).toEqual(new Uint16Array([1, 1]));
    const hits = run.finish();
    expect(hits.find((e) => e.target.noteId === "live")).toMatchObject({ grade: "exactPlus", code: "K1" });
    expect(hits.filter((e) => e.grade === "break").map((e) => e.target.part)).toEqual(["head"]);
    expect(replay(c, run.recording(settings)).finish()).toEqual(hits);
  });

  it.each(MODES)("marks only the assisted part in %s mode", (mode) => {
    const run = new PlaySession(compilePlayChart(chart(tap(), hold("h", 2), flick(), sky(segment())), { mode }));
    run.push(move(T - 500_000, 0));
    for (const event of run.finish()) {
      const auto = automatic(mode, event.target.family);
      expect(event.auto).toBe(auto);
      expect(event.grade).toBe(auto ? "exactPlus" : "break");
      expect(event.errorUs).toBeUndefined();
    }
    expect(analyze(run.state.events).stats).toBeUndefined();
  });

  for (const mode of MODES) {
    it.each([[-300_000, 0.75], [300_000, 1.25], [-17_509, 1.5], [0, 1]])(
      mode + " aligns automated steps at input adjustment %i µs and rate %f", (inputOffsetUs, rate) => {
        const source = chart(hold(), flick(), sky(segment()));
        const c = compilePlayChart(source, { mode, rate, inputOffsetUs });
        const mixed = mode === "ground" || mode === "sky";
        const shift = mixed ? -Math.round(inputOffsetUs * rate) || 0 : 0;
        expect(c.assistShiftUs).toBe(shift);
        const run = new PlaySession(c);
        run.feed([down(T), move(T, 550_000)]);
        const events = run.finish();
        expect(events).toHaveLength(10);
        for (const event of events) {
          expect(event.grade).toBe("exactPlus");
          if (event.auto) {
            expect(event.decidedUs).toBe(event.target.timeUs + shift);
            expect(event.errorUs).toBeUndefined();
          } else if (event.target.part === "head") expect(event.errorUs).toBe(0);
        }
        for (const step of c.steps) {
          if (step.kind === "holdStart" || step.kind === "holdEnd") {
            expect(step.at).toBe((step.kind === "holdStart" ? T : 2 * T) + (mode === "sky" ? shift : 0));
          } else if (step.kind === "skyStart" || step.kind === "skyEnd") {
            expect(step.at).toBe((step.kind === "skyStart" ? T : 2 * T) + (mode === "ground" ? shift : 0));
          }
        }
        const recording = run.recording({ ...settings, inputOffsetUs });
        expect(replay(c, recording).finish()).toEqual(events);
        if (mixed) expect(() => replay(compilePlayChart(source, { mode, rate, inputOffsetUs: inputOffsetUs + 1 }), recording))
          .toThrow(/不匹配/);
      });
  }
});

describe("score, aggregate and trajectory analysis", () => {
  it("matches the retail Japanese wiki result example including its fractional ceiling", () => {
    // Observed family totals and grades. Their order here is synthetic, with
    // a single Hold BREAK positioned to give the observed longest link, 639.
    const expected = { tap: 119, hold: 432, sky: 253, flick: 176 };
    for (const rules of [PLAYTEST_RULES, DEMO_RULES] as const) {
      const s = new Score(980, rules, expected);
      const add = (family: Family, grade: Grade, count: number) => {
        for (let i = 0; i < count; i++) s.add(grade, family);
      };
      add("tap", "exactPlus", 87);
      add("tap", "exact", 29);
      add("tap", "near", 3);
      add("hold", "exactPlus", 221);
      add("hold", "break", 1);
      add("hold", "exactPlus", 159);
      add("hold", "exact", 49);
      add("hold", "near", 2);
      add("sky", "exactPlus", 253);
      add("flick", "exactPlus", 176);
      s.finalize();
      expect(s.counts).toEqual({ exactPlus: 896, exact: 78, near: 5, break: 1 });
      expect(s.pending).toEqual({ tap: 0, hold: 0, sky: 0, flick: 0 });
      expect(s.maxCombo).toBe(639);
      expect(s.points).toBe(99_643_754);
      expect(s.resultPoints).toBe(rules === PLAYTEST_RULES ? 99_643_754 : 99_643_753);
      expect(rank(s.resultPoints)).toBe("EX+");
      expect(s.paceValue).toBe(rules === PLAYTEST_RULES ? 15 : 13);
      expect(s.completion).toBe("Dive Cleared");
    }
  });

  it("recovers 100/N, 50/N and clamps to ±15 for the retail gauge", () => {
    expect(PACE_LIMIT).toBe(15);
    const s = new Score(200);
    expect(s.pace).toBe(15);
    s.add("break");
    expect(s.pace).toBe(14);
    s.add("exact");
    expect(s.pace).toBe(14.5);
    s.add("exactPlus");
    expect(s.pace).toBe(15);
    s.add("near");
    expect(s.pace).toBe(15);
    for (let i = 0; i < 41; i++) s.add("break");
    expect(s.pace).toBe(-15);
    const snapshot = s.snapshot();
    s.add("near");
    expect(s.pace).toBe(-14.75);
    s.add("exactPlus");
    expect(s.pace).toBe(-14.25);
    s.restore(snapshot);
    expect(s.snapshot()).toEqual(snapshot);
  });

  it.each([
    ["Cryogenic FBD", 1600, 154, 67, 49, 95_589_836, "AA"],
    ["Minerva FBD", 1479, 111, 20, 11, 98_705_983, "EX"],
    ["Everything ULT", 554, 41, 0, 0, 100_000_554, "EX+"],
  ] as const)("matches the published %s aggregate, independent of event order", (_, shiny, perfect, near, misses, points, grade) => {
    const inputs: Grade[] = [...Array(shiny).fill("exactPlus"), ...Array(perfect).fill("exact"),
      ...Array(near).fill("near"), ...Array(misses).fill("break")];
    for (const sequence of [inputs, inputs.slice().reverse()]) {
      const s = new Score(sequence.length);
      for (const g of sequence) s.add(g);
      s.finalize();
      expect(s.resultPoints).toBe(points);
      expect(rank(s.resultPoints)).toBe(grade);
    }
  });

  it.each([299, 300, 301])("keeps the exact sign near zero over %i scoring records", (total) => {
    const s = new Score(total);
    for (let i = 0; i < total - 19; i++) s.add("exact");
    for (let i = 0; i < 16; i++) s.add("break");
    for (let i = 0; i < 3; i++) s.add("exact");
    expect(s.paceValue).toBe((300 - total) / total);
    expect(s.completion).toBe(total > 300 ? "Dive Failed" : "Dive Cleared");
  });

  it.each(["tap", "hold", "sky", "flick"] as const)("distinguishes pending %s from a settled BREAK", (family) => {
    const counts = { tap: 1, hold: 1, sky: 1, flick: 1 };
    const s = new Score(4, PLAYTEST_RULES, counts);
    for (const other of Object.keys(counts) as Family[]) if (other !== family) s.add("exactPlus", other);
    expect(s.pending![family]).toBe(1);
    expect(s.completion).toBe("—");
    expect(s.accuracy).toBe(1);
    expect(s.counts.break).toBe(0);
    const before = s.snapshot();
    s.finalize();
    expect(s.completion).toBe("Dive Failed");
    expect(s.accuracy).toBe(0.75);
    expect(s.paceValue).toBe(15);
    expect(s.resultPoints).toBe(75_000_003);
    s.restore(before);
    expect(s.completion).toBe("—");
    s.add("break", family);
    s.finalize();
    expect(s.paceValue).toBe(14);
    expect(s.resultPoints).toBe(75_000_003);
    expect(s.completion).toBe("Dive Cleared");
    expect(() => s.add("exact", family)).toThrow(/判定数/);
  });

  it("keeps unresolved records through early None and expires missing actions as BREAK", () => {
    const c = compilePlayChart(chart(tap(), hold("h", 2), flick(), sky(segment())));
    expect(c.targetCounts).toEqual({ tap: 1, hold: 5, sky: 4, flick: 1 });
    const session = new PlaySession(c);
    session.feed([move(T - 260_000, 0), down(T - 150_001)]);
    session.advance(T - 150_001);
    expect(session.state.score.pending).toEqual(c.targetCounts);
    expect(session.state.score.completion).toBe("—");
    session.finish();
    expect(session.state.score.pending).toEqual({ tap: 0, hold: 0, sky: 0, flick: 0 });
    expect(session.state.score.counts.break).toBe(11);
    expect(session.state.score.completion).toBe("Dive Cleared");
    expect(session.state.score.paceValue).toBe(4);
    expect(c.targetCounts).toEqual({ tap: 1, hold: 5, sky: 4, flick: 1 });
  });

  it.each([0, 1, 2, 23])("returns 100 million plus only the %i Shiny bonuses for all EXACT", (shiny) => {
    const s = new Score(23);
    for (let i = 0; i < 23; i++) s.add(i < shiny ? "exactPlus" : "exact");
    expect(s.resultPoints).toBe(100_000_000 + shiny);
    expect(s.completion).toBe("Perfect Dive");
    expect(s.accuracy).toBe(1);
  });

  it("does a single aggregate ceiling and gives NEAR a continuing combo", () => {
    const s = new Score(3);
    s.add("exactPlus");
    expect(s.points).toBe(33_333_335);
    s.add("near");
    expect(s.points).toBe(50_000_001);
    expect(s.combo).toBe(2);
    s.add("break");
    expect(s.combo).toBe(0);
    expect(s.maxCombo).toBe(2);
    expect(s.accuracy).toBe(0.5);
    expect(s.completion).toBe("Dive Cleared");
    const perfect = new Score(3);
    for (let i = 0; i < 3; i++) perfect.add("exactPlus");
    expect(perfect.points).toBe(100_000_003);
    expect(perfect.completion).toBe("Perfect Dive");
    const link = new Score(2);
    link.add("exact");
    link.add("near");
    expect(link.completion).toBe("Full Link");
    expect(link.points).toBe(75_000_000);
    const fail = new Score(14, DEMO_RULES);
    for (let i = 0; i < 14; i++) fail.add("break");
    expect(fail.completion).toBe("Dive Failed");
    expect(fail.pace).toBe(-1);
    expect(new Score(0).completion).toBe("—");
  });
  it("truncates the original total only on the Demo result screen, retaining the HUD ceiling", () => {
    const score = new Score(3, DEMO_RULES);
    score.add("exactPlus");
    score.add("break");
    score.add("break");
    expect(score.points).toBe(33_333_335);
    expect(score.resultPoints).toBe(33_333_334);
    expect(new Score(0).resultPoints).toBe(0);
    for (const total of [1, 3, 9, 103, 65_536]) {
      const p = new Score(total);
      for (let i = 0; i < total; i++) p.add("exactPlus");
      expect(p.resultPoints).toBe(100_000_000 + total);
      expect(p.points).toBe(p.resultPoints);
      expect(p.maxCombo).toBe(total);
    }
  });
  it.each([[-1, -1], [-0.995, -1], [-0.99499, 0], [-0.5, 0], [0, 0], [0.995, 1], [12.994, 12], [13, 13]])(
    "applies the Demo completion threshold to rounded integer pace at %f", (pace, value) => {
      const score = new Score(1, DEMO_RULES);
      score.add("break");
      score.restore({ ...score.snapshot(), paceUnits: pace });
      expect(score.paceValue).toBe(value);
      expect(score.completion).toBe(value < 0 ? "Dive Failed" : "Dive Cleared");
    });
  it("clamps Demo pace before recovery and restores the score snapshot including counts", () => {
    const score = new Score(50, DEMO_RULES);
    for (let i = 0; i < 30; i++) score.add("break");
    expect(score.pace).toBe(-13);
    const low = score.snapshot();
    score.add("near");
    expect(score.pace).toBe(-12.5);
    score.add("exact");
    expect(score.pace).toBe(-11.5);
    score.restore(low);
    expect(score.snapshot()).toEqual(low);
    expect(score.counts.near).toBe(0);
  });
  it.each([[99, "EX+", "EX"], [98, "EX", "AA"], [95, "AA", "A"], [90, "A", "B"], [85, "B", "C"],
    [80, "C", "D"]] as const)("uses the %i million rank cutoff", (value, on, below) => {
    expect(rank(value * T)).toBe(on);
    expect(rank(value * T - 1)).toBe(below);
  });

  it("excludes automatic events, ticks, and undefined errors and credits the actual wide lane", () => {
    const c = compilePlayChart(chart(tap("a", 1, 2), hold("b", 3), tap("c", 5), sky(segment())), { mode: "ground" });
    const run = new PlaySession(c);
    run.feed([down(T - 20_000, 2), down(T + 40_000, 3)]);
    const a = analyze(run.finish());
    expect(a.total.total).toBe(11);
    expect(a.stats).toEqual({ mean: 10_000, median: 10_000, sd: 30_000, early: 1, late: 1, size: 2 });
    expect(a.histogram[8]).toBe(1);
    expect(a.histogram[14]).toBe(1);
    expect(a.groups.sky.assisted).toBe(4);
    expect(a.lanes[1].total).toBe(0);
    expect(a.lanes[2].stats!.median).toBe(-20_000);
  });

  it("uses the same interval limits in device checks and replay, with sorted timestamps and no fabricated data", () => {
    expect(deviceIntervals([])).toMatchObject({ size: 0, p50: undefined, activeMaxUs: undefined });
    const timestamps = [0, 0, 8000, 16_001, 116_001, 216_002];
    const shuffled = Object.freeze([116_001, 0, 8000, 0, 216_002, 16_001]);
    const summary = deviceIntervals(shuffled);
    expect(summary).toEqual(pointerIntervals(timestamps.map((t) => move(t, 0)), 1));
    expect(summary).toEqual({ size: 4, same: 1, idle: 1, maxUs: 100_001, activeMaxUs: 100_000,
      p50: 8_000, p95: 100_000, p99: 100_000, over8: .5 });
    const packets = Array.from({ length: 240_000 }, (_, i) => i * 125);
    expect(deviceIntervals(packets)).toMatchObject({ size: 239_999, p99: 125, idle: 0, over8: 0 });
  });

  it("requires five calibration inliers, rejects an outlier, and measures pointer intervals in device time", () => {
    expect(calibrate([])).toBeUndefined();
    expect(calibrate([1, 2])?.recommendedUs).toBeUndefined();
    expect(calibrate([27_000, 26_000, 28_000, 29_000, 27_000, -140_000])).toMatchObject({
      rejected: 1, recommendedUs: 27_000, size: 5,
    });
    expect(pointerIntervals([0, 500, 500, 4500, 9000, 19_000, 120_000].map((t) => move(t, 0)), 0.5))
      .toMatchObject({ p50: 8000, p95: 20_000, p99: 20_000, maxUs: 202_000, same: 1, idle: 1, size: 5, over8: 0.4 });
  });

  it("does not mix the device epoch with chart timestamps when a sample has no device time", () => {
    const inputs = [
      { ...move(T, 0), deviceUs: 90 * T },
      move(T + 500, 0),
      { ...move(T + 1_500, 0), deviceUs: 90 * T + 3_200 },
      { ...move(T + 2_000, 0), deviceUs: 90 * T + 4_400 },
    ];
    expect(pointerIntervals(inputs, 0.5)).toMatchObject({ size: 3, p50: 1_200, p95: 2_000, maxUs: 2_000, idle: 0 });
  });

  it("rebuilds actual pointer samples, inherited safety and forced intervals without mutating scores", () => {
    const s = sky(segment("a", T, T + 100_000), segment("b", T + 100_000, T + 350_000));
    const p = new PlaySession(compilePlayChart(chart(s, flick())));
    p.feed([move(T, T), move(T + 301_027, 500_000, T)]);
    const events = p.finish();
    const before = digest(p);
    const trace = traceFor(p, events.at(-1)!.target);
    expect(trace[0].safeUs).toBe(100_000);
    expect(trace.at(-1)).toMatchObject({ x: 0.5, forcedUs: 300_000, linked: false, inside: true });
    expect(trace.some((point) => point.timeUs === T + 301_027)).toBe(true);
    const swipe = traceFor(p, events.find((e) => e.target.family === "flick")!.target);
    expect(swipe.filter((p) => p.timeUs === T).map((p) => p.x)).toContain(T / T);
    expect(digest(p)).toEqual(before);
  });
});
