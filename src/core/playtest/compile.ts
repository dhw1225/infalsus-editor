import { FLICK_WINDOWS_US as F, GROUND_WINDOWS_US as G, sustainTimes } from "../sampling";
import { TimingMap } from "../timing";
import { rationalToNumber } from "../rational";
import { isSkyAreaNote, type ChartV1, type HoldNote } from "../types";
import { automatic, SKY_JOIN_US, SKY_SCALE, type PlayRange, type SkySpan, type Target, type RunOptions } from "./rules";

type Task =
  | { kind: "holdStart" | "holdEnd"; note: HoldNote }
  | { kind: "skyStart" | "skyEnd"; span: SkySpan }
  | { kind: "expiry" | "assist" | "sample" | "flickOpen" | "probe" | "holdOpen"; target: Target };

export type Step = Task & { at: number };
export interface PlayChart extends RunOptions {
  readonly source: ChartV1;
  readonly range: PlayRange;
  readonly finishUs: number;
  readonly targets: readonly Target[];
  readonly lanes: readonly (readonly Target[])[];
  readonly steps: readonly Step[];
  readonly warnings: readonly string[];
}

function checked(value: number): number {
  if (!Number.isSafeInteger(value)) throw new Error("试玩时间超出安全整数范围。");
  return value;
}

export function fullRange(chart: ChartV1, audioDurationUs = 0): PlayRange {
  let startUs = 0;
  let endUs = Math.max(1, audioDurationUs);
  for (const note of chart.notes) {
    if (isSkyAreaNote(note)) {
      for (const segment of note.segments) {
        startUs = Math.min(startUs, segment.startUs);
        endUs = Math.max(endUs, segment.endUs + 1);
      }
    } else {
      startUs = Math.min(startUs, note.timeUs);
      endUs = Math.max(endUs, note.timeUs + (note.type === "hold" ? note.durationUs : 0) + 1);
    }
  }
  return { startUs: checked(startUs), endUs: checked(endUs) };
}

const MAX_TARGETS = 500_000;

const order: Record<Step["kind"], number> = {
  expiry: 0, holdStart: 1, skyStart: 1, flickOpen: 1, holdOpen: 1,
  probe: 2, sample: 3, assist: 3, holdEnd: 4, skyEnd: 4,
};
export function beforeInputs(step: Step): boolean {
  return order[step.kind] < 2;
}

export function compilePlayChart(
  chart: ChartV1,
  options: Partial<RunOptions> & { range?: PlayRange; audioDurationUs?: number } = {},
): PlayChart {
  const mode = options.mode ?? "manual";
  const rate = options.rate ?? 1;
  const range = { ...(options.range ?? fullRange(chart, options.audioDurationUs)) };
  const { startUs, endUs } = range;
  if (checked(endUs) <= checked(startUs) || !Number.isFinite(rate) || rate <= 0) {
    throw new Error("请检查练习起止时间和播放倍率。");
  }
  const timing = new TimingMap(chart);
  const targets: Target[] = [];
  const lanes = Array.from({ length: 6 }, () => [] as Target[]);
  const spans: SkySpan[] = [];
  const steps: Step[] = [];
  const warnings: string[] = [];
  if (chart.native?.unknownLines.length) warnings.push("未知原生行已在工程中保留，试玩只处理支持的指令。");
  let finishUs = endUs;
  const add = (target: Target) => {
    if (targets.length >= MAX_TARGETS) throw new Error("计分点超过 50 万个，请缩短练习区间或检查 BPM。");
    targets.push(target);
    const t = target.timeUs;
    if (automatic(mode, target.family)) {
      steps.push({ at: t, kind: "assist", target });
    } else if (target.family === "sky") {
      steps.push({ at: t, kind: "sample", target });
    } else {
      const flick = target.family === "flick";
      const w = flick ? F : G;
      const expiry = checked(t + w.near + 1);
      finishUs = Math.max(finishUs, expiry);
      steps.push({ at: expiry, kind: "expiry", target });
      if (flick) {
        steps.push({ at: checked(t - F.near), kind: "flickOpen", target });
        // The same unconsumed swipe can become eligible as the time window tightens.
        for (const delta of [-F.near, -F.exact, -F.exactPlus, 0, 1]) {
          steps.push({ at: t + delta, kind: "probe", target });
        }
      } else if (target.part === "head") {
        for (let lane = target.note.laneStart; lane < target.note.laneStart + target.note.laneSpan; lane++) {
          lanes[lane].push(target);
        }
      } else {
        const at = Math.max(t - G.exactPlus, startUs);
        steps.push({ at, kind: "holdOpen", target }, { at, kind: "probe", target });
      }
      if (flick || target.part !== "head") {
        for (const d of [w.exactPlus + 1, w.exact + 1]) {
          steps.push({ at: t + d, kind: "probe", target });
        }
      }
    }
  };

  for (const note of chart.notes) {
    const noteId = note.id;
    if (isSkyAreaNote(note)) {
      for (const segment of note.segments) {
        if (segment.startUs >= endUs || segment.endUs < startUs) continue;
        spans.push({
          segment, noteId,
          startUs: Math.max(segment.startUs, startUs),
          endUs: Math.min(segment.endUs, endUs),
        });
      }
      continue;
    }
    const t = checked(note.timeUs);
    if (t >= endUs) continue;
    if (note.type === "flick") {
      if (t < startUs) continue;
      const center = rationalToNumber(note.center);
      const half = rationalToNumber(note.width) / 2;
      add({ family: "flick", index: targets.length, part: "head", timeUs: t, noteId, note,
        left: (center - half) * SKY_SCALE, right: (center + half) * SKY_SCALE });
      continue;
    }
    if (note.laneStart < 0 || note.laneSpan < 1 || note.laneStart + note.laneSpan > 6) {
      throw new Error("地面音符超出六轨，请先在校验面板修正轨道。");
    }
    if (t >= startUs) add({ family: note.type, index: targets.length, part: "head", timeUs: t, noteId, note });
    if (note.type === "hold") {
      const end = checked(t + note.durationUs);
      if (end < startUs) continue;
      steps.push({ at: Math.max(startUs, t), kind: "holdStart", note },
        { at: Math.min(endUs, end), kind: "holdEnd", note });
      for (const { timeUs, terminal } of sustainTimes(t, end, timing.bpmMicroAt(t), range)) {
        add({ family: "hold", index: targets.length, terminal,
          part: timeUs === end ? "tail" : "tick", timeUs, noteId, note });
      }
    }
  }
  spans.sort((a, b) => a.segment.startUs - b.segment.startUs);
  let previous: SkySpan | undefined;
  for (const span of spans) {
    const { segment } = span;
    if (previous && Math.abs(segment.startUs - previous.segment.endUs) <= SKY_JOIN_US) {
      span.previous = previous;
    }
    steps.push({ at: span.startUs, kind: "skyStart", span }, { at: span.endUs, kind: "skyEnd", span });
    for (const { timeUs } of sustainTimes(segment.startUs, segment.endUs, timing.bpmMicroAt(segment.startUs), range)) {
      add({ family: "sky", index: targets.length,
        part: timeUs === segment.endUs ? "tail" : "tick", noteId: span.noteId, timeUs, span });
    }
    previous = span;
  }
  for (const lane of lanes) lane.sort((a, b) => a.timeUs - b.timeUs || a.index - b.index);
  steps.sort((a, b) => a.at - b.at || order[a.kind] - order[b.kind]);
  return { source: chart, range, mode, rate, finishUs, targets, steps, lanes, warnings };
}
