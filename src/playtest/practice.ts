import { objectIdsInTimeRange } from "../core/editorControls";
import { isSkyAreaNote, noteEndUs, noteStartUs, type ChartV1 } from "../core/types";
import { mirroredNote } from "../core/noteEditing";
import { fullRange, groundForPlay, type PlayRange, type ReplaySettings } from "../core/playtest";
import type { PlaytestPreferences } from "./preferences";

export const modeNames = {
  manual: "全手动", ground: "地面手动", sky: "SKY 手动", auto: "自动演示",
};
export const modeHint = {
  manual: "键盘与鼠标", ground: "SKY 自动", sky: "地面自动", auto: "全部自动",
};

export interface PracticeSource {
  chart: ChartV1;
  title: string;
  artist?: string;
  jacket?: File;
  positionUs: number;
  durationUs: number;
  missingAudio: boolean;
  selection?: PlayRange;
  loop?: PlayRange;
  chartSpeed: number;
  rate: number;
}

/** Transform the disposable chart view only. Keep IDs and timing for return-to-editor. */
export function practiceChart(chart: ChartV1, mirror: boolean): ChartV1 {
  return {
    ...chart,
    notes: chart.notes.map((note) => {
      const normalized = note.type === "tap" || note.type === "hold" ? groundForPlay(note) : note;
      return mirror ? mirroredNote(normalized) : normalized;
    }),
    events: mirror ? chart.events.map((event) => event.type === "lane-visibility"
      ? { ...event, lane: 5 - event.lane } : event) : chart.events,
  };
}

export function selectedRange(
  chart: ChartV1, ids: string[], start?: number, end?: number, segmentId?: string,
): PlayRange | undefined {
  const selected = new Set(ids);
  // The editor retains its last time handles when the user selects a
  // different note. Only reuse them while they still describe this selection.
  if (!segmentId && start !== undefined && end !== undefined && start < end) {
    const matches = objectIdsInTimeRange(chart.notes, chart.events, start, end);
    // The editor includes both handles. Gameplay uses a half-open interval.
    if (matches.length === selected.size && matches.every((id) => selected.has(id))) return { startUs: start, endUs: end + 1 };
  }
  let startUs = Infinity;
  let endUs = -Infinity;
  for (const note of chart.notes) {
    if (!selected.has(note.id)) continue;
    if (segmentId && isSkyAreaNote(note)) {
      const span = note.segments.find((s) => s.id === segmentId);
      if (span) return { startUs: span.startUs, endUs: span.endUs + 1 };
    }
    startUs = Math.min(startUs, noteStartUs(note));
    endUs = Math.max(endUs, noteEndUs(note) + 1);
  }
  return startUs < endUs ? { startUs, endUs } : undefined;
}

export function practiceRanges(source: PracticeSource) {
  const whole = fullRange(source.chart, source.durationUs);
  return {
    whole,
    current: source.positionUs < whole.endUs ? { ...whole, startUs: source.positionUs } : undefined,
    selection: source.selection,
    loop: source.loop,
  };
}

export interface PracticePlan {
  /** Only a non-looping whole-chart run opens the final report. */
  whole: boolean;
  range: PlayRange;
  label: string;
  repeat: boolean;
  rate: number;
  chartSpeed: number;
  prefs: PlaytestPreferences;
}

export function settingsFor(plan: PracticePlan): ReplaySettings {
  const { rate, chartSpeed, prefs } = plan;
  return {
    mode: prefs.mode, rate, chartSpeed, audioOffsetUs: prefs.audioOffsetUs, visualOffsetUs: prefs.visualOffsetUs,
    inputOffsetUs: prefs.inputOffsetUs, bindings: prefs.bindings, sensitivity: prefs.sensitivity,
    pointerMode: prefs.pointerMode, mirror: prefs.mirror,
    unadjustedMovement: prefs.pointerMode === "relative" && prefs.unadjustedMovement,
  };
}

export function clockLabel(timeUs: number, precision = 3): string {
  const sign = timeUs < 0 ? "−" : "";
  const value = Math.round(Math.abs(timeUs) / 10 ** (6 - precision));
  const seconds = Math.floor(value / 10 ** precision);
  const pad = (n: number, places = 2) => String(n).padStart(places, "0");
  const fraction = precision ? "." + pad(value % 10 ** precision, precision) : "";
  return sign + pad(Math.floor(seconds / 60)) + ":" + pad(seconds % 60) + fraction;
}

export function timeError(us: number | undefined, precision = 1): string {
  if (us === undefined) return "—";
  return (us > 0 ? "+" : "") + (us / 1_000).toFixed(precision) + " ms";
}
