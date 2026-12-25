import { FLICK_WINDOWS_US as F, GROUND_WINDOWS_US as G, sustainPlan, sustainTimes } from "../sampling";
import { hasEmptyCrossSection } from "./sky";
import { TimingMap } from "../timing";
import { rationalToNumber } from "../rational";
import { nativeFlickDirectionCode } from "../spc";
import { isSkyAreaNote, type ChartV1, type FlickNote, type HoldNote } from "../types";
import {
  automatic, DEMO_RULES, PLAYTEST_RULES, SKY_JOIN_US, SKY_SCALE, type FamilyCounts, type GroundNote,
  type PlayRange, type RuleVersion, type RunOptions, type SkySpan, type Target,
} from "./rules";

type Task =
  | { kind: "holdStart" | "holdEnd"; note: HoldNote }
  | { kind: "skyStart" | "skyEnd"; span: SkySpan }
  | { kind: "expiry" | "assist" | "sample" | "flickOpen" | "probe" | "holdOpen"; target: Target };

export type Step = Task & { at: number };

interface HoldWindow {
  /** A cut-in may already be past the head, or have no nonterminal sample. */
  headIndex?: number;
  lastInterruptibleIndex?: number;
  lastOffsetUs: number;
}

export interface PlayChart extends RunOptions {
  readonly rules: RuleVersion;
  readonly mirror: boolean;
  readonly source: ChartV1;
  readonly range: PlayRange;
  readonly finishUs: number;
  readonly inputOffsetUs: number;
  /** Add this to an automatic chart time to compare it to the manual input clock. */
  readonly assistShiftUs: number;
  readonly targets: readonly Target[];
  readonly targetCounts: Readonly<FamilyCounts>;
  readonly lanes: readonly (readonly Target[])[];
  readonly holdWindows: ReadonlyMap<HoldNote, HoldWindow>;
  readonly steps: readonly Step[];
  readonly warnings: readonly string[];
}

/** Side key plane selection precedes span expansion in the Demo. Retain the
 * source note and its validation warning, normalize only the practice copy. */
export function groundForPlay<T extends GroundNote>(note: T): T {
  return (note.laneStart === 0 || note.laneStart === 5) && Number.isSafeInteger(note.laneSpan) && note.laneSpan > 1
    ? { ...note, laneSpan: 1 } : note;
}

function intersectsRange(note: GroundNote | FlickNote, range: PlayRange): boolean {
  return note.timeUs < range.endUs && (note.timeUs >= range.startUs ||
    (note.type === "hold" && note.timeUs + note.durationUs >= range.startUs));
}

/** Warnings specific to previewing decoded rows. The editor's full chart
 * validation and the native parser remain responsible for authoring issues. */
export function playWarnings(chart: ChartV1, range?: PlayRange, mirror = false): string[] {
  const warnings: string[] = [];
  let side = 0;
  let crossing = 0;
  let flicks = 0;
  let pinches = 0;
  for (const note of chart.notes) {
    if (isSkyAreaNote(note)) {
      for (const s of note.segments) if (hasEmptyCrossSection(s, range)) pinches++;
      continue;
    }
    if (range && !intersectsRange(note, range)) continue;
    if (note.type === "flick") {
      if (note.nativeCode !== undefined &&
        nativeFlickDirectionCode(note.direction, note.nativeCode) !== nativeFlickDirectionCode(note.direction)) flicks++;
    } else if (mirror) {
      if (note.laneStart === 0 && note.laneSpan > 1) crossing++;
    } else if (groundForPlay(note) !== note) side++;
    else if (note.laneStart > 0 && note.laneStart < 5 && note.laneStart + note.laneSpan === 6) crossing++;
  }
  if (chart.native?.unknownLines.length) warnings.push("未知原生行已在工程中保留，试玩只处理支持的指令。");
  if (side) warnings.push(`${side} 个侧轨音符的跨度无效，试玩仅使用对应侧键。`);
  if (crossing) warnings.push(`${crossing} 个中央宽键延伸到${mirror ? "左" : "右"}侧轨，试玩按标注范围判定。`);
  if (flicks) warnings.push(`${flicks} 个 Flick 的原生方向码未确认，试玩采用编辑器显示的方向。`);
  if (pinches) warnings.push(`${pinches} 个 SkyArea 分段的边界交叉，部分时刻含容差也无可接范围。短暂越界可由安全时间覆盖。`);
  return warnings;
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

/** Join adjacent groups of equal start times only when exactly one pair
 * qualifies. Looking at the latest possible successor end first avoids a
 * quadratic search on charts with thousands of coincident segments. */
function joinGroups(spans: readonly SkySpan[], from: number, mid: number, to: number, used: Set<SkySpan>): void {
  const start = spans[mid].segment.startUs;
  let latestEnd = -Infinity;
  for (let i = mid; i < to; i++) {
    if (!spans[i].previous) latestEnd = Math.max(latestEnd, spans[i].segment.endUs);
  }
  let previous: SkySpan | undefined;
  for (let i = from; i < mid; i++) {
    const span = spans[i];
    const end = span.segment.endUs;
    if (used.has(span) || end >= latestEnd || Math.abs(start - end) > SKY_JOIN_US) continue;
    if (previous) return;
    previous = span;
  }
  if (!previous) return;
  let next: SkySpan | undefined;
  for (let i = mid; i < to; i++) {
    const span = spans[i];
    if (span.previous || span.segment.endUs <= previous.segment.endUs) continue;
    if (next) return;
    next = span;
  }
  if (!next) return;
  next.previous = previous;
  if (next.startUs > previous.endUs) previous.bridgeGapUs = next.startUs - previous.endUs;
  used.add(previous);
}

function joinAdjacent(spans: readonly SkySpan[], used: Set<SkySpan>): void {
  let from = 0;
  let mid = 0;
  for (let to = 1; to <= spans.length; to++) {
    if (to < spans.length && spans[to].segment.startUs === spans[mid].segment.startUs) continue;
    if (mid > 0) joinGroups(spans, from, mid, to, used);
    from = mid;
    mid = to;
  }
}

/** Build the transient join index once, from fresh SkySpan wrappers with no
 * previous or bridgeGapUs. Sort stably by segment.startUs (the original time,
 * before clipping) in chart order. Only the wrappers are modified.
 * Reserve each unambiguous same-note join before considering adjacent groups
 * from different editing objects, so parallel chains retain their own safety. */
export function connectSpans(spans: readonly SkySpan[]): void {
  const byNote = new Map<string, SkySpan[]>();
  const used = new Set<SkySpan>();
  for (const span of spans) {
    const list = byNote.get(span.noteId);
    if (list) list.push(span);
    else byNote.set(span.noteId, [span]);
  }
  for (const list of byNote.values()) joinAdjacent(list, used);
  joinAdjacent(spans, used);
}

export function compilePlayChart(
  chart: ChartV1,
  options: Partial<RunOptions> & { range?: PlayRange; audioDurationUs?: number; rules?: RuleVersion } = {},
): PlayChart {
  const rules = options.rules ?? PLAYTEST_RULES;
  if (rules !== PLAYTEST_RULES && rules !== DEMO_RULES) throw new Error("不支持此试玩规则版本。");
  const mirror = options.mirror ?? false;
  const mode = options.mode ?? "manual";
  const rate = options.rate ?? 1;
  const inputOffsetUs = checked(options.inputOffsetUs ?? 0);
  const range = { ...(options.range ?? fullRange(chart, options.audioDurationUs)) };
  const { startUs, endUs } = range;
  if (checked(endUs) <= checked(startUs) || !Number.isFinite(rate) || rate <= 0) {
    throw new Error("请检查练习起止时间和播放倍率。");
  }
  // In mixed play the session advances in corrected input time. An assisted
  // event still belongs to the uncorrected song instant. Shift its queue entry
  // only, preserving the target, segment and editing coordinates for analysis.
  const assistShiftUs = (mode === "ground" || mode === "sky")
    ? checked(-Math.round(rate * inputOffsetUs)) || 0 : 0;
  const holdShift = automatic(mode, "hold") ? assistShiftUs : 0;
  const skyShift = automatic(mode, "sky") ? assistShiftUs : 0;
  const timing = new TimingMap(chart);
  const targets: Target[] = [];
  const targetCounts: FamilyCounts = { tap: 0, hold: 0, flick: 0, sky: 0 };
  const lanes = Array.from({ length: 6 }, () => [] as Target[]);
  const holdWindows = new Map<HoldNote, HoldWindow>();
  const spans: SkySpan[] = [];
  const steps: Step[] = [];
  const warnings = playWarnings(chart, range, mirror);
  let finishUs = endUs;
  const add = (target: Target) => {
    if (targets.length >= MAX_TARGETS) throw new Error("计分点超过 50 万个，请缩短练习区间或检查 BPM。");
    targets.push(target);
    targetCounts[target.family]++;
    const t = target.timeUs;
    if (automatic(mode, target.family)) {
      steps.push({ at: checked(t + assistShiftUs), kind: "assist", target });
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
    if (!intersectsRange(note, range)) continue;
    if (note.type === "flick") {
      const center = rationalToNumber(note.center);
      const half = rationalToNumber(note.width) / 2;
      add({ family: "flick", index: targets.length, part: "head", timeUs: t, noteId, note,
        left: (center - half) * SKY_SCALE, right: (center + half) * SKY_SCALE });
      continue;
    }
    // Mirrors are normalized before reflection. A crossing central note can
    // now start at lane zero and must retain all of its covered lanes.
    const ground = mirror ? note : groundForPlay(note);
    if (!Number.isInteger(ground.laneStart) || !Number.isInteger(ground.laneSpan) ||
      ground.laneStart < 0 || ground.laneSpan < 1 || ground.laneStart + ground.laneSpan > 6) {
      throw new Error("地面音符超出六轨，请先在校验面板修正轨道。");
    }
    const headIndex = t >= startUs ? targets.length : undefined;
    if (headIndex !== undefined) add({ family: ground.type, index: headIndex, part: "head", timeUs: t, noteId, note: ground });
    if (ground.type === "hold") {
      const end = checked(t + ground.durationUs);
      steps.push({ at: checked(Math.max(startUs, t) + holdShift), kind: "holdStart", note: ground },
        { at: checked(Math.min(endUs, end) + holdShift), kind: "holdEnd", note: ground });
      const { times, lastOffsetUs } = sustainPlan(t, end, timing.bpmMicroAt(t), range);
      const window: HoldWindow = { headIndex, lastOffsetUs };
      for (const { timeUs, terminal } of times) {
        if (!terminal) window.lastInterruptibleIndex = targets.length;
        add({ family: "hold", index: targets.length, terminal,
          part: timeUs === end ? "tail" : "tick", timeUs, noteId, note: ground });
      }
      holdWindows.set(ground, window);
    }
  }
  spans.sort((a, b) => a.segment.startUs - b.segment.startUs);
  connectSpans(spans);
  for (const span of spans) {
    const { segment } = span;
    steps.push({ at: checked(span.startUs + skyShift), kind: "skyStart", span },
      { at: checked(span.endUs + skyShift), kind: "skyEnd", span });
    for (const { timeUs } of sustainTimes(segment.startUs, segment.endUs, timing.bpmMicroAt(segment.startUs), range)) {
      add({ family: "sky", index: targets.length,
        part: timeUs === segment.endUs ? "tail" : "tick", noteId: span.noteId, timeUs, span });
    }
  }
  for (const lane of lanes) lane.sort((a, b) => a.timeUs - b.timeUs || a.index - b.index);
  steps.sort((a, b) => a.at - b.at || order[a.kind] - order[b.kind]);
  finishUs = Math.max(finishUs, steps.at(-1)?.at ?? endUs);
  return { source: chart, range, mode, rules, mirror, rate, inputOffsetUs, assistShiftUs, finishUs,
    targets, targetCounts, steps, lanes, holdWindows, warnings };
}
