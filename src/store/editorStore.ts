import {
  applyPatches,
  enablePatches,
  produceWithPatches,
  type Draft,
  type Patch,
} from "immer";
import { create } from "zustand";
import {
  createEmptyProject,
  createEmptyChart,
  createId,
  DEFAULT_TRACK_SPEED,
  DIFFICULTIES,
  normalizeTrackSpeed,
  rationalFromFloat,
  TimingMap,
} from "../core";
import type {
  ChartV1,
  Difficulty,
  NoteV1,
  ProjectBundleV1,
  Tool,
} from "../core";

enablePatches();

interface HistoryEntry {
  label: string;
  patches: Patch[];
  inversePatches: Patch[];
  activeDifficultyBefore?: Difficulty;
  activeDifficultyAfter?: Difficulty;
}

export interface EditorAlert {
  title: string;
  message: string;
}

interface EditorState {
  bundle?: ProjectBundleV1;
  activeDifficulty?: Difficulty;
  tool: Tool;
  selectedIds: string[];
  snapSubdivision: number;
  snapEnabled: boolean;
  currentTimeUs: number;
  playbackRate: number;
  trackSpeed: number;
  playing: boolean;
  alert?: EditorAlert;
  past: HistoryEntry[];
  future: HistoryEntry[];
  dirty: boolean;
  projectPath?: string;
  statusMessage: string;
  execute: (
    label: string,
    recipe: (draft: Draft<ProjectBundleV1>) => void,
    nextActiveDifficulty?: Difficulty,
  ) => void;
  undo: () => void;
  redo: () => void;
  createProject: (difficulty: Difficulty, level: string) => void;
  addDifficulty: (difficulty: Difficulty, level: string) => boolean;
  removeDifficulty: (difficulty: Difficulty) => boolean;
  loadProject: (bundle: ProjectBundleV1, projectPath?: string) => void;
  markSaved: (projectPath?: string) => void;
  setActiveDifficulty: (difficulty: Difficulty) => void;
  setTool: (tool: Tool) => void;
  setSelection: (ids: string[]) => void;
  setSnapSubdivision: (value: number) => void;
  setSnapEnabled: (enabled: boolean) => void;
  setCurrentTimeUs: (timeUs: number) => void;
  setPlaybackRate: (rate: number) => void;
  setTrackSpeed: (speed: number) => void;
  setPlaying: (playing: boolean) => void;
  showAlert: (title: string, message: string) => void;
  dismissAlert: () => void;
  setStatusMessage: (message: string) => void;
  addAt: (timeUs: number, laneOrPosition: number) => string | undefined;
  updateNote: (id: string, updater: (note: Draft<NoteV1>) => void) => void;
  appendFieldSegment: (noteId: string) => void;
  removeFieldSegment: (noteId: string, segmentId: string) => void;
  moveFieldStart: (noteId: string, startUs: number) => void;
  setFieldSegmentDuration: (noteId: string, segmentId: string, durationUs: number) => void;
  deleteSelected: () => void;
}

function chartOf(bundle: ProjectBundleV1, difficulty: Difficulty): ChartV1 {
  const chart = bundle.charts[difficulty];
  if (!chart) throw new Error(`工程中不存在 ${difficulty} 难度`);
  return chart;
}

function firstDifficulty(bundle: ProjectBundleV1): Difficulty | undefined {
  return DIFFICULTIES.find((difficulty) => bundle.charts[difficulty] !== undefined);
}

function validActiveDifficulty(
  bundle: ProjectBundleV1,
  preferred?: Difficulty,
): Difficulty | undefined {
  return preferred && bundle.charts[preferred] ? preferred : firstDifficulty(bundle);
}

function sortChartReferences(bundle: Draft<ProjectBundleV1>): void {
  bundle.manifest.charts.sort(
    (left, right) => DIFFICULTIES.indexOf(left.difficulty) - DIFFICULTIES.indexOf(right.difficulty),
  );
}

export const useEditorStore = create<EditorState>((set, get) => ({
  bundle: undefined,
  activeDifficulty: undefined,
  tool: "select",
  selectedIds: [],
  snapSubdivision: 4,
  snapEnabled: true,
  currentTimeUs: 0,
  playbackRate: 1,
  trackSpeed: DEFAULT_TRACK_SPEED,
  playing: false,
  alert: undefined,
  past: [],
  future: [],
  dirty: false,
  statusMessage: "请选择新建或打开工程",

  execute: (label, recipe, nextActiveDifficulty) => set((state) => {
    if (!state.bundle) return state;
    const [bundle, patches, inversePatches] = produceWithPatches(state.bundle, (draft) => {
      recipe(draft);
      draft.manifest.metadata.updatedAt = new Date().toISOString();
    });
    if (patches.length === 0) return state;
    const activeDifficultyAfter = validActiveDifficulty(bundle, nextActiveDifficulty ?? state.activeDifficulty);
    return {
      bundle,
      activeDifficulty: activeDifficultyAfter,
      past: [...state.past, {
        label,
        patches,
        inversePatches,
        activeDifficultyBefore: state.activeDifficulty,
        activeDifficultyAfter,
      }].slice(-200),
      future: [],
      dirty: true,
      statusMessage: label,
    };
  }),

  undo: () => set((state) => {
    const entry = state.past.at(-1);
    if (!entry || !state.bundle) return state;
    const bundle = applyPatches(state.bundle, entry.inversePatches);
    return {
      bundle,
      activeDifficulty: validActiveDifficulty(bundle, entry.activeDifficultyBefore),
      selectedIds: [],
      past: state.past.slice(0, -1),
      future: [entry, ...state.future],
      dirty: true,
      statusMessage: `撤销：${entry.label}`,
    };
  }),

  redo: () => set((state) => {
    const entry = state.future[0];
    if (!entry || !state.bundle) return state;
    const bundle = applyPatches(state.bundle, entry.patches);
    return {
      bundle,
      activeDifficulty: validActiveDifficulty(bundle, entry.activeDifficultyAfter),
      selectedIds: [],
      past: [...state.past, entry],
      future: state.future.slice(1),
      dirty: true,
      statusMessage: `重做：${entry.label}`,
    };
  }),

  createProject: (difficulty, level) => set({
    bundle: createEmptyProject(difficulty, level),
    activeDifficulty: difficulty,
    selectedIds: [],
    currentTimeUs: 0,
    playing: false,
    past: [],
    future: [],
    dirty: true,
    projectPath: undefined,
    statusMessage: "已新建工程",
  }),

  addDifficulty: (difficulty, level) => {
    const state = get();
    if (!state.bundle || !state.activeDifficulty || state.bundle.charts[difficulty]) return false;
    const sourceTiming = chartOf(state.bundle, state.activeDifficulty).baseTiming;
    state.execute(`添加 ${difficulty.toUpperCase()} 难度`, (draft) => {
      const chart = createEmptyChart(difficulty, sourceTiming.bpmMicro / 1_000_000, level);
      chart.baseTiming = { ...sourceTiming };
      draft.charts[difficulty] = chart;
      draft.manifest.charts.push({
        difficulty,
        chartFile: `charts/${difficulty}.ifchart.json`,
      });
      sortChartReferences(draft);
    }, difficulty);
    set({ selectedIds: [] });
    return true;
  },

  removeDifficulty: (difficulty) => {
    const state = get();
    if (!state.bundle || !state.bundle.charts[difficulty]) return false;
    const remaining = DIFFICULTIES.filter(
      (candidate) => candidate !== difficulty && state.bundle?.charts[candidate],
    );
    if (remaining.length === 0) {
      set({ statusMessage: "工程必须至少保留一个难度" });
      return false;
    }
    const removedIndex = DIFFICULTIES.indexOf(difficulty);
    const nextDifficulty = state.activeDifficulty === difficulty
      ? (remaining.find((candidate) => DIFFICULTIES.indexOf(candidate) > removedIndex) ?? remaining[0])
      : state.activeDifficulty;
    state.execute(`移除 ${difficulty.toUpperCase()} 难度`, (draft) => {
      delete draft.charts[difficulty];
      draft.manifest.charts = draft.manifest.charts.filter(
        (reference) => reference.difficulty !== difficulty,
      );
    }, nextDifficulty);
    set({ selectedIds: [] });
    return true;
  },

  loadProject: (bundle, projectPath) => set({
    bundle,
    activeDifficulty: firstDifficulty(bundle),
    selectedIds: [],
    currentTimeUs: 0,
    playing: false,
    past: [],
    future: [],
    dirty: false,
    projectPath,
    statusMessage: "工程已打开",
  }),

  markSaved: (projectPath) => set((state) => ({
    dirty: false,
    projectPath: projectPath ?? state.projectPath,
    statusMessage: "工程已保存",
  })),
  setActiveDifficulty: (activeDifficulty) => set((state) => (
    state.bundle?.charts[activeDifficulty]
      ? { activeDifficulty, selectedIds: [] }
      : state
  )),
  setTool: (tool) => set({ tool }),
  setSelection: (selectedIds) => set({ selectedIds }),
  setSnapSubdivision: (snapSubdivision) => set({ snapSubdivision }),
  setSnapEnabled: (snapEnabled) => set({ snapEnabled }),
  setCurrentTimeUs: (currentTimeUs) => set({ currentTimeUs: Math.max(-5_000_000, Math.round(currentTimeUs)) }),
  setPlaybackRate: (playbackRate) => set({ playbackRate }),
  setTrackSpeed: (trackSpeed) => set({ trackSpeed: normalizeTrackSpeed(trackSpeed) }),
  setPlaying: (playing) => set({ playing }),
  showAlert: (title, message) => set({ alert: { title, message } }),
  dismissAlert: () => set({ alert: undefined }),
  setStatusMessage: (statusMessage) => set({ statusMessage }),

  addAt: (timeUs, laneOrPosition) => {
    const state = get();
    if (!state.bundle || !state.activeDifficulty) return undefined;
    const id = createId();
    const { tool, activeDifficulty } = state;
    const sourceChart = chartOf(state.bundle, activeDifficulty);
    const defaultDurationUs = new TimingMap(sourceChart).durationUsForBeats(timeUs, 1);
    state.execute(`放置 ${tool}`, (draft) => {
      const chart = chartOf(draft as ProjectBundleV1, activeDifficulty) as Draft<ChartV1>;
      switch (tool) {
        case "tap":
          chart.notes.push({ id, type: "tap", timeUs, laneStart: Math.round(laneOrPosition), laneSpan: 1 });
          break;
        case "hold":
          chart.notes.push({ id, type: "hold", timeUs, durationUs: defaultDurationUs, laneStart: Math.round(laneOrPosition), laneSpan: 1 });
          break;
        case "flick-left":
        case "flick-right":
          chart.notes.push({
            id,
            type: "flick",
            timeUs,
            center: rationalFromFloat(laneOrPosition),
            width: rationalFromFloat(0.18),
            direction: tool === "flick-left" ? "left" : "right",
          });
          break;
        case "field": {
          const center = Math.min(0.8, Math.max(0.2, laneOrPosition));
          chart.notes.push({
            id,
            type: "field",
            segments: [{
              id: createId(),
              startUs: timeUs,
              endUs: timeUs + defaultDurationUs,
              start: { center: rationalFromFloat(center), width: rationalFromFloat(0.25) },
              end: { center: rationalFromFloat(center), width: rationalFromFloat(0.25) },
              centerEasing: "linear",
              widthEasing: "linear",
            }],
          });
          break;
        }
        case "tempo":
          chart.events.push({
            id, type: "tempo", timeUs,
            bpmMicro: chart.baseTiming.bpmMicro,
            meterNumerator: chart.baseTiming.meterNumerator,
            meterDenominator: chart.baseTiming.meterDenominator,
            phaseMode: "reset",
          });
          break;
        case "scroll":
          chart.events.push({ id, type: "scroll-speed", timeUs, multiplierMicro: 1_000_000 });
          break;
        case "lane":
          chart.events.push({ id, type: "lane-visibility", timeUs, lane: Math.round(laneOrPosition), enabled: false });
          break;
        default:
          return;
      }
    });
    if (tool !== "select") set({ selectedIds: [id] });
    return tool === "select" ? undefined : id;
  },

  updateNote: (id, updater) => {
    const { activeDifficulty, execute } = get();
    if (!activeDifficulty) return;
    execute("修改音符", (draft) => {
      const note = draft.charts[activeDifficulty]?.notes.find((item) => item.id === id);
      if (note) updater(note);
    });
  },

  appendFieldSegment: (noteId) => {
    const state = get();
    if (!state.bundle || !state.activeDifficulty) return;
    const chart = chartOf(state.bundle, state.activeDifficulty);
    const note = chart.notes.find((item) => item.id === noteId);
    if (note?.type !== "field") return;
    const last = note.segments.at(-1);
    if (!last) return;
    const durationUs = new TimingMap(chart).durationUsForBeats(last.endUs, 1);
    const segmentId = createId();
    state.execute("追加 Field 分段", (draft) => {
      const target = draft.charts[state.activeDifficulty!]?.notes.find((item) => item.id === noteId);
      if (target?.type !== "field") return;
      const previous = target.segments.at(-1);
      if (!previous) return;
      target.segments.push({
        id: segmentId,
        startUs: previous.endUs,
        endUs: previous.endUs + durationUs,
        start: {
          center: { ...previous.end.center },
          width: { ...previous.end.width },
        },
        end: {
          center: { ...previous.end.center },
          width: { ...previous.end.width },
        },
        centerEasing: "linear",
        widthEasing: "linear",
      });
    });
  },

  removeFieldSegment: (noteId, segmentId) => {
    const state = get();
    if (!state.activeDifficulty) return;
    state.execute("删除 Field 分段", (draft) => {
      const target = draft.charts[state.activeDifficulty!]?.notes.find((item) => item.id === noteId);
      if (target?.type !== "field" || target.segments.length <= 1) return;
      const index = target.segments.findIndex((segment) => segment.id === segmentId);
      if (index < 0) return;
      const removed = target.segments[index];
      const removedDurationUs = removed.endUs - removed.startUs;
      target.segments.splice(index, 1);
      for (let suffixIndex = index; suffixIndex < target.segments.length; suffixIndex += 1) {
        target.segments[suffixIndex].startUs -= removedDurationUs;
        target.segments[suffixIndex].endUs -= removedDurationUs;
      }
    });
  },

  moveFieldStart: (noteId, startUs) => {
    const state = get();
    if (!state.activeDifficulty) return;
    state.execute("修改 Field 起点", (draft) => {
      const target = draft.charts[state.activeDifficulty!]?.notes.find((item) => item.id === noteId);
      if (target?.type !== "field" || !target.segments[0]) return;
      const deltaUs = Math.round(startUs) - target.segments[0].startUs;
      for (const segment of target.segments) {
        segment.startUs += deltaUs;
        segment.endUs += deltaUs;
      }
    });
  },

  setFieldSegmentDuration: (noteId, segmentId, durationUs) => {
    const state = get();
    if (!state.activeDifficulty) return;
    state.execute("修改 Field 分段时长", (draft) => {
      const target = draft.charts[state.activeDifficulty!]?.notes.find((item) => item.id === noteId);
      if (target?.type !== "field") return;
      const index = target.segments.findIndex((segment) => segment.id === segmentId);
      if (index < 0) return;
      const segment = target.segments[index];
      const nextDurationUs = Math.max(1, Math.round(durationUs));
      const deltaUs = nextDurationUs - (segment.endUs - segment.startUs);
      segment.endUs = segment.startUs + nextDurationUs;
      for (let suffixIndex = index + 1; suffixIndex < target.segments.length; suffixIndex += 1) {
        target.segments[suffixIndex].startUs += deltaUs;
        target.segments[suffixIndex].endUs += deltaUs;
      }
    });
  },

  deleteSelected: () => {
    const { activeDifficulty, selectedIds, execute } = get();
    if (!activeDifficulty || selectedIds.length === 0) return;
    const selected = new Set(selectedIds);
    execute(`删除 ${selectedIds.length} 个对象`, (draft) => {
      const chart = draft.charts[activeDifficulty];
      if (!chart) return;
      chart.notes = chart.notes.filter((note) => !selected.has(note.id));
      chart.events = chart.events.filter((event) => !selected.has(event.id));
    });
    set({ selectedIds: [] });
  },
}));

export function activeChart(
  state: Pick<EditorState, "bundle" | "activeDifficulty">,
): ChartV1 | undefined {
  return state.activeDifficulty ? state.bundle?.charts[state.activeDifficulty] : undefined;
}
