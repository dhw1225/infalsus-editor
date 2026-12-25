import { expect, it } from "vitest";
import { parseNativeChart } from "../src/core/spc";
import type { ChartV1 } from "../src/core/types";
import { compilePlayChart, PlaySession, relativeMotion, type Motion, type PlayInput } from "../src/core/playtest";
import { chart, flick, hold, segment, sky } from "./helpers/playtest";
import { distribution, report, stressChart } from "./helpers/playtestStress";

/** Simulate a device epoch separate from the chart at 1×. Both clocks
 * are synthetic, independent of elapsed Node time and hardware polling. */
function move(timeUs: number, x: number, previous = 500_000): Motion {
  return { kind: "move", timeUs, deviceUs: timeUs + 2_000_000, x, dx: x - previous };
}

/** One virtual 1 kHz mouse with 8 kHz bursts. */
function inputStream(source: ChartV1, endUs: number): PlayInput[] {
  const inputs: PlayInput[] = [];
  const keys = ["ShiftLeft", "KeyA", "KeyS", "KeyD", "KeyF", "Space"];
  for (const note of source.notes) {
    if (note.type !== "tap" && note.type !== "hold") continue;
    const { laneStart: lane, timeUs } = note;
    const release = note.type === "hold" ? note.durationUs : 12_000;
    inputs.push({ kind: "down", timeUs, lane, code: keys[lane] },
      { kind: "up", timeUs: timeUs + release, lane, code: keys[lane] });
  }
  let previous = 500_000;
  for (let t = 0; t < endUs; t += t % 10_000_000 < 1_000_000 ? 125 : 1_000) {
    const x = Math.round(500_000 + 390_000 * Math.sin(t / 31_000));
    inputs.push(move(t, x, previous));
    previous = x;
  }
  return inputs.sort((a, b) => a.timeUs - b.timeUs);
}

function checkReplay(session: PlaySession) {
  // Compare each decision without traversing the linked SKY predecessor chains.
  const replay = new PlaySession(session.chart);
  replay.feed(session.inputs);
  const actual = session.finish();
  const expected = replay.finish();
  expect(session.pending).toBe(0);
  expect(actual.length).toBe(session.chart.targets.length);
  expect(expected.length).toBe(actual.length);
  for (let i = 0; i < actual.length; i++) {
    const a = actual[i];
    const b = expected[i];
    if (a.target !== b.target || a.grade !== b.grade || a.decidedUs !== b.decidedUs ||
      a.score !== b.score || a.combo !== b.combo || a.errorUs !== b.errorUs ||
      a.reason !== b.reason || a.evidenceUs !== b.evidenceUs || a.lane !== b.lane ||
      a.code !== b.code || a.inputIndex !== b.inputIndex || a.interruptedUs !== b.interruptedUs ||
      a.sweepEndX !== b.sweepEndX || a.auto !== b.auto) throw new Error(`Divergent judgement ${i}`);
  }
  expect(session.state.score).toEqual(replay.state.score);
  expect(session.state.motion.snapshot()).toEqual(replay.state.motion.snapshot());
  expect([...session.state.skySeeds.values()]).toEqual([...replay.state.skySeeds.values()]);
}

/** Keep GC pauses in the reported timings, and identify how much of the
 * slowest advance actually overlaps V8 collection, using the same clock. */
function observeCollections() {
  const entries: PerformanceEntry[] = [];
  const observer = new PerformanceObserver((list) => entries.push(...list.getEntries()));
  observer.observe({ entryTypes: ["gc"] });
  return async (start: number, duration: number) => {
    // Node dispatches these records asynchronously after the synchronous run.
    await new Promise((resolve) => setTimeout(resolve, 0));
    entries.push(...observer.takeRecords());
    observer.disconnect();
    return entries.reduce((sum, event) => {
      const from = Math.max(start, event.startTime);
      const to = Math.min(start + duration, event.startTime + event.duration);
      return sum + Math.max(0, to - from);
    }, 0);
  };
}

it.each([1_000, 10_000, 30_000])("times %i mixed notes, 120 Hz updates, swipes and late packets", async (count) => {
  const { chart: source, warnings } = parseNativeChart(stressChart(count, "mixed"));
  expect(warnings).toEqual([]);
  expect(source.notes.length).toBe(count);
  const before = performance.now();
  const compiled = compilePlayChart(source);
  const compileMs = performance.now() - before;
  const end = compiled.range.endUs - 1;
  const inputs = inputStream(source, end);
  const session = new PlaySession(compiled);
  const updates: number[] = [];
  const pushes: number[] = [];
  let peakQueue = 0;
  let history = 0;
  let index = 0;
  let peakStart = 0;
  let peakMs = 0;
  const gcOverlap = observeCollections();
  for (let frame = 0; ; frame++) {
    const at = Math.min(end, Math.round(frame * 1_000_000 / 120));
    while (index < inputs.length && inputs[index].timeUs <= at) {
      // Sample one push in sixteen to avoid retaining an extra long array.
      const input = inputs[index++];
      if (index % 16) session.push(input);
      else {
        const start = performance.now();
        session.push(input);
        pushes.push(1_000 * (performance.now() - start));
      }
    }
    peakQueue = Math.max(peakQueue, session.pending);
    const start = performance.now();
    session.advance(at);
    const ms = performance.now() - start;
    updates.push(1_000 * ms);
    if (ms > peakMs) { peakStart = start; peakMs = ms; }
    history = Math.max(history, session.state.motion.size);
    if (at === end) break;
  }
  const peakGcMs = await gcOverlap(peakStart, peakMs);
  expect(peakQueue).toBeGreaterThanOrEqual(66);
  expect(peakQueue).toBeLessThanOrEqual(80);
  // A closed 50 ms window can contain at most 401 samples at 8 kHz.
  expect(history).toBe(401);
  expect(session.revisions).toBe(0);
  const lateMs = [8_000, 50_000, 200_000].map((delay) => {
    const start = performance.now();
    session.push(move(end - delay, 70_000));
    session.advance(end);
    return performance.now() - start;
  });
  expect(session.revisions).toBe(3);
  report("Playtest core", {
    count, targets: compiled.targets.length, steps: compiled.steps.length, inputs: index, peakQueue, history,
    compileMs, updateUs: distribution(updates), peakGcMs, pushUs: distribution(pushes), lateMs,
  });
  checkReplay(session);
});

it("keeps frame work local on a long chart with a quarter-million scoring samples", () => {
  const source = chart();
  source.baseTiming.bpmMicro = 240_000_000;
  for (let i = 0; i < 5_000; i++) {
    const start = i * 3_000_000;
    source.notes.push(hold("h" + i, 1, 2, 3_000_000, start),
      sky(segment("s" + i, start, start + 3_000_000)));
  }
  const start = performance.now();
  const compiled = compilePlayChart(source);
  const compileMs = performance.now() - start;
  expect(compiled.targets.length).toBe(245_000);
  let reads = 0;
  const countAccess = <T>(array: readonly T[]) => new Proxy(array, {
    get(target, key, receiver) {
      if (typeof key === "string" && /^\d+$/.test(key)) reads++;
      return Reflect.get(target, key, receiver);
    },
  });
  const session = new PlaySession({ ...compiled,
    steps: countAccess(compiled.steps), targets: countAccess(compiled.targets), lanes: compiled.lanes.map(countAccess),
  });
  const end = compiled.range.endUs - 1;
  session.advance(end - 1_000_000);
  const stepAtStart = session.state.step;
  reads = 0;
  const samples: number[] = [];
  for (let at = end - 999_875; at <= end; at += 125) {
    const x = 350_000 + ((at % 500_000) / 125) * 75;
    const event = move(at, x, x - 75);
    const start = performance.now();
    session.push(event);
    session.advance(at);
    samples.push(1_000 * (performance.now() - start));
  }
  // Four lookaheads per input (next time, pre/post-input boundaries, exit)
  // plus reads for the local steps, independent of the 744k steps before them.
  const executed = session.state.step - stepAtStart;
  const localReads = reads;
  expect(executed).toBeLessThan(100);
  expect(reads).toBeLessThanOrEqual(samples.length * 4 + executed * 5);
  // A 200 ms delivery stall near the end must not replay hours of history.
  // At 8 kHz allow one extra checkpoint interval on either side of the gap.
  reads = 0;
  session.push(move(end - 200_000, 450_000));
  session.advance(end);
  report("Playtest sustains", { targets: compiled.targets.length, steps: compiled.steps.length,
    compileMs, eventUs: distribution(samples), executed, localReads, rollbackReads: reads });
  expect(session.revisions).toBe(1);
  expect(reads).toBeLessThan(4 * 2_400 + 5 * executed);
  expect(session.finish()).toHaveLength(compiled.targets.length);
  expect(session.pending).toBe(0);
});

it("recovers a delayed burst of subpixel reversals against a busy Field at 8 kHz", () => {
  const source = chart(sky(segment("ribbon", 0, 2_000_000)),
    ...Array.from({ length: 48 }, (_, i) => flick("f" + i, i % 2 ? "left" : "right", 500_000 + i * 12_000)));
  const compiled = compilePlayChart(source);
  const stepUs = 125;
  function sampler(run: PlaySession) {
    let raw = 500_000, residue = 0;
    return (from: number, to: number) => {
      for (let t = from; t < to; t += stepUs) {
        const delta = ((t / stepUs) % 32 < 16 ? 1 : -1) * 333.55;
        const motion = relativeMotion(t, t + 2_000_000, raw, residue, delta)!;
        raw = motion.rawX ?? motion.x;
        residue = motion.endResidue ?? 0;
        run.push(motion, "relative");
      }
    };
  }
  const normal = new PlaySession(compiled);
  sampler(normal)(0, 1_000_000);
  normal.finish();
  const results = [];
  for (const delay of [8_000, 50_000, 100_000, 200_000]) {
    const run = new PlaySession(compiled);
    const feed = sampler(run);
    const split = 1_000_000 - delay;
    feed(0, split - delay);
    feed(split, 1_000_000);
    run.advance(1_000_000);
    const start = performance.now();
    feed(split - delay, split);
    const queued = performance.now();
    run.advance(1_000_000);
    const end = performance.now();
    results.push({ n: delay / stepUs, enqueueMs: queued - start, repairAndJudgeMs: end - queued });
    expect(run.revisions).toBe(1);
    expect(run.inputs).toEqual(normal.inputs);
    expect(run.finish()).toEqual(normal.state.events);
    checkReplay(run);
  }
  report("Playtest late relative", { results });
});
