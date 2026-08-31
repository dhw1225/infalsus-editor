import { compareRational, rational } from "./rational";
import { skyPointBoundsWithinTrack } from "./noteEditing";
import { skyAreaTimesConnected } from "./skyArea";
import { TimingMap } from "./timing";
import { isSkyAreaNote } from "./types";
import type {
  ChartV1,
  Difficulty,
  SkyAreaSegment,
  NoteV1,
  ValidationIssue,
} from "./types";

const ZERO_RATIONAL = rational(0);
const ONE_RATIONAL = rational(1);

function activeLanesForDifficulty(difficulty: Difficulty): Set<number> {
  switch (difficulty) {
    case "minimal":
      return new Set([1, 2, 3, 4]);
    case "evolved":
      return new Set([0, 1, 2, 3, 4]);
    default:
      return new Set([0, 1, 2, 3, 4, 5]);
  }
}

function validateSkyAreaSegment(segment: SkyAreaSegment, groupId: string): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (segment.endUs <= segment.startUs) {
    issues.push({ severity: "error", code: "sky-area.duration", message: "SkyArea 段的结束时间必须晚于开始时间。", objectId: groupId });
  }
  for (const [label, point] of [["起点", segment.start], ["终点", segment.end]] as const) {
    if (compareRational(point.width, ZERO_RATIONAL) <= 0
      || compareRational(point.width, ONE_RATIONAL) > 0) {
      issues.push({ severity: "error", code: "sky-area.width", message: `${label}宽度必须在 0 到 1 之间。`, objectId: groupId });
    }
    if (!skyPointBoundsWithinTrack(point)) {
      issues.push({ severity: "error", code: "sky-area.bounds", message: `${label}边界超出天空轨道。`, objectId: groupId });
    }
  }
  return issues;
}

function validateNote(note: NoteV1, chart: ChartV1, timing: TimingMap): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (note.type === "tap" || note.type === "hold") {
    const laneEnd = note.laneStart + note.laneSpan - 1;
    if (note.laneStart < 0 || note.laneStart > 5 || note.laneSpan < 1 || laneEnd > 5) {
      issues.push({ severity: "error", code: "lane.range", message: "地面音符的轨道范围必须位于 0–5。", objectId: note.id });
    }
    if ((note.laneStart === 0 || note.laneStart === 5) && note.laneSpan !== 1) {
      issues.push({ severity: "error", code: "lane.side-span", message: "侧轨音符不能跨轨。", objectId: note.id });
    }
    if (note.laneStart > 0 && note.laneStart < 5 && laneEnd > 4) {
      issues.push({ severity: "error", code: "lane.floor-span", message: "中间轨跨轨范围不能延伸到侧轨。", objectId: note.id });
    }
    if (chart.difficulty !== "forbidden" && note.laneSpan > 1) {
      issues.push({ severity: "warning", code: "difficulty.span", message: "官方规则中跨轨音符仅见于 FORBIDDEN。", objectId: note.id });
    }
    const active = activeLanesForDifficulty(chart.difficulty);
    for (let lane = note.laneStart; lane <= laneEnd; lane += 1) {
      if (!active.has(lane)) {
        issues.push({ severity: "warning", code: "difficulty.lane", message: `轨道 ${lane} 不在 ${chart.difficulty.toUpperCase()} 的默认有效轨道中。`, objectId: note.id });
        break;
      }
    }
    if (note.type === "hold" && note.durationUs <= 0) {
      issues.push({ severity: "error", code: "hold.duration", message: "Hold 时长必须大于 0。", objectId: note.id });
    }
  }

  if (note.type === "flick") {
    if (compareRational(note.width, ZERO_RATIONAL) <= 0
      || compareRational(note.width, ONE_RATIONAL) > 0
      || !skyPointBoundsWithinTrack(note)) {
      issues.push({ severity: "error", code: "flick.bounds", message: "Flick 必须完整位于天空轨道内。", objectId: note.id });
    }
    if (note.nativeCode !== undefined && ![4, 16].includes(note.nativeCode)) {
      issues.push({ severity: "warning", code: "flick.native-code", message: `原生 Flick 值 ${note.nativeCode} 的含义尚未确认。`, objectId: note.id });
    }
  }

  if (isSkyAreaNote(note)) {
    if (note.segments.length === 0) {
      issues.push({ severity: "error", code: "sky-area.empty", message: "SkyArea 至少需要一个分段。", objectId: note.id });
    }
    note.segments.forEach((segment, index) => {
      issues.push(...validateSkyAreaSegment(segment, note.id));
      const previous = note.segments[index - 1];
      if (previous && !skyAreaTimesConnected(previous.endUs, segment.startUs, timing)) {
        issues.push({ severity: "warning", code: "sky-area.gap", message: "同组 SkyArea 分段之间存在超过当前 BPM 连接容差的时间偏差。", objectId: note.id });
      }
    });
  }
  return issues;
}

export function validateChart(chart: ChartV1): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const timing = new TimingMap(chart);
  if (chart.baseTiming.beats.numerator <= 0 || chart.baseTiming.beats.denominator <= 0) {
    issues.push({ severity: "error", code: "timing.beats", message: "Chart beats must be positive" });
  }
  const ids = new Set<string>();
  for (const item of [...chart.notes, ...chart.events]) {
    if (ids.has(item.id)) {
      issues.push({ severity: "error", code: "id.duplicate", message: `对象 ID 重复：${item.id}`, objectId: item.id });
    }
    ids.add(item.id);
  }
  for (const note of chart.notes) issues.push(...validateNote(note, chart, timing));
  const groundNotes = chart.notes.filter(
    (note): note is Extract<NoteV1, { type: "tap" | "hold" }> => note.type === "tap" || note.type === "hold",
  );
  const reported = new Set<string>();
  for (let lane = 0; lane < 6; lane += 1) {
    const laneNotes = groundNotes
      .filter((note) => lane >= note.laneStart && lane < note.laneStart + note.laneSpan)
      .sort((left, right) => left.timeUs - right.timeUs);
    let activeHolds: Extract<NoteV1, { type: "hold" }>[] = [];
    for (let index = 0; index < laneNotes.length;) {
      const timeUs = laneNotes[index].timeUs;
      activeHolds = activeHolds.filter((hold) => hold.timeUs + hold.durationUs > timeUs);
      const group: typeof laneNotes = [];
      while (index < laneNotes.length && laneNotes[index].timeUs === timeUs) {
        group.push(laneNotes[index]);
        index += 1;
      }
      if (activeHolds.length > 0) {
        reported.add(activeHolds[0].id);
        group.forEach((note) => reported.add(note.id));
      }
      if (group.length > 1) group.forEach((note) => reported.add(note.id));
      activeHolds.push(...group.filter(
        (note): note is Extract<NoteV1, { type: "hold" }> => note.type === "hold" && note.durationUs > 0,
      ));
    }
  }
  for (const note of groundNotes) {
    if (!reported.has(note.id)) continue;
    issues.push({
      severity: "warning",
      code: "ground.overlap",
      message: "该地面按键与另一个地面按键的占用时间和轨道重叠。",
      objectId: note.id,
    });
  }
  for (const event of chart.events) {
    if (event.type === "lane-visibility" && (event.lane < 0 || event.lane > 5)) {
      issues.push({ severity: "error", code: "lane-event.range", message: "轨道显示事件的轨道必须位于 0–5。", objectId: event.id });
    }
    if (event.type === "tempo" && event.bpmMicro <= 0) {
      issues.push({ severity: "error", code: "tempo.bpm", message: "BPM 必须大于 0。", objectId: event.id });
    }
    if (event.type === "tempo" && (event.beats.numerator <= 0 || event.beats.denominator <= 0)) {
      issues.push({ severity: "error", code: "tempo.beats", message: "Tempo beats must be positive", objectId: event.id });
    }
    if (event.type === "scroll-speed" && event.multiplierMicro <= 0) {
      issues.push({ severity: "error", code: "scroll.multiplier", message: "流速倍率必须大于 0。", objectId: event.id });
    }
  }
  return issues;
}
