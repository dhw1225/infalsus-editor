import {
  applyPatches,
  enablePatches,
  produceWithPatches,
  type Draft,
  type Patch,
} from "immer";
import { create } from "zustand";
import {
  createDemoProject,
  createEmptyProject,
  createId,
  rationalFromFloat,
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
}

interface EditorState {
  bundle: ProjectBundleV1;
  activeDifficulty: Difficulty;
  tool: Tool;
  selectedIds: string[];
  snapSubdivision: number;
  snapEnabled: boolean;
  currentTimeUs: number;
  playbackRate: number;
  visualSpeed: number;
  playing: boolean;
  previewVisible: boolean;
  past: HistoryEntry[];
  future: HistoryEntry[];
  dirty: boolean;
  projectPath?: string;
  statusMessage: string;
  execute: (label: string, recipe: (draft: Draft<ProjectBundleV1>) => void) => void;
  undo: () => void;
  redo: () => void;
  newProject: () => void;
  loadProject: (bundle: ProjectBundleV1, projectPath?: string) => void;
  markSaved: (projectPath?: string) => void;
  setActiveDifficulty: (difficulty: Difficulty) => void;
  setTool: (tool: Tool) => void;
  setSelection: (ids: string[]) => void;
  setSnapSubdivision: (value: number) => void;
  setSnapEnabled: (enabled: boolean) => void;
  setCurrentTimeUs: (timeUs: number) => void;
  setPlaybackRate: (rate: number) => void;
  setVisualSpeed: (speed: number) => void;
  setPlaying: (playing: boolean) => void;
  setPreviewVisible: (visible: boolean) => void;
  setStatusMessage: (message: string) => void;
  addAt: (timeUs: number, laneOrPosition: number) => string | undefined;
  updateNote: (id: string, updater: (note: Draft<NoteV1>) => void) => void;
  deleteSelected: () => void;
}

function chartOf(bundle: ProjectBundleV1, difficulty: Difficulty): ChartV1 {
  return bundle.charts[difficulty];
}

export const useEditorStore = create<EditorState>((set, get) => ({
  bundle: createDemoProject(),
  activeDifficulty: "forbidden",
  tool: "select",
  selectedIds: [],
  snapSubdivision: 4,
  snapEnabled: true,
  currentTimeUs: 0,
  playbackRate: 1,
  visualSpeed: 1,
  playing: false,
  previewVisible: true,
  past: [],
  future: [],
  dirty: false,
  statusMessage: "示例工程已就绪",

  execute: (label, recipe) => set((state) => {
    const [bundle, patches, inversePatches] = produceWithPatches(state.bundle, (draft) => {
      recipe(draft);
      draft.manifest.metadata.updatedAt = new Date().toISOString();
    });
    if (patches.length === 0) return state;
    return {
      bundle,
      past: [...state.past, { label, patches, inversePatches }].slice(-200),
      future: [],
      dirty: true,
      statusMessage: label,
    };
  }),

  undo: () => set((state) => {
    const entry = state.past.at(-1);
    if (!entry) return state;
    return {
      bundle: applyPatches(state.bundle, entry.inversePatches),
      past: state.past.slice(0, -1),
      future: [entry, ...state.future],
      dirty: true,
      statusMessage: `撤销：${entry.label}`,
    };
  }),

  redo: () => set((state) => {
    const entry = state.future[0];
    if (!entry) return state;
    return {
      bundle: applyPatches(state.bundle, entry.patches),
      past: [...state.past, entry],
      future: state.future.slice(1),
      dirty: true,
      statusMessage: `重做：${entry.label}`,
    };
  }),

  newProject: () => set({
    bundle: createEmptyProject(),
    activeDifficulty: "minimal",
    selectedIds: [],
    currentTimeUs: 0,
    past: [],
    future: [],
    dirty: true,
    projectPath: undefined,
    statusMessage: "已新建工程",
  }),

  loadProject: (bundle, projectPath) => set({
    bundle,
    activeDifficulty: "minimal",
    selectedIds: [],
    currentTimeUs: 0,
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
  setActiveDifficulty: (activeDifficulty) => set({ activeDifficulty, selectedIds: [] }),
  setTool: (tool) => set({ tool }),
  setSelection: (selectedIds) => set({ selectedIds }),
  setSnapSubdivision: (snapSubdivision) => set({ snapSubdivision }),
  setSnapEnabled: (snapEnabled) => set({ snapEnabled }),
  setCurrentTimeUs: (currentTimeUs) => set({ currentTimeUs: Math.max(-5_000_000, Math.round(currentTimeUs)) }),
  setPlaybackRate: (playbackRate) => set({ playbackRate }),
  setVisualSpeed: (visualSpeed) => set({ visualSpeed }),
  setPlaying: (playing) => set({ playing }),
  setPreviewVisible: (previewVisible) => set({ previewVisible }),
  setStatusMessage: (statusMessage) => set({ statusMessage }),

  addAt: (timeUs, laneOrPosition) => {
    const state = get();
    const id = createId();
    const { tool, activeDifficulty } = state;
    state.execute(`放置 ${tool}`, (draft) => {
      const chart = chartOf(draft as ProjectBundleV1, activeDifficulty) as Draft<ChartV1>;
      switch (tool) {
        case "tap":
          chart.notes.push({ id, type: "tap", timeUs, laneStart: Math.round(laneOrPosition), laneSpan: 1 });
          break;
        case "hold":
          chart.notes.push({ id, type: "hold", timeUs, durationUs: 1_000_000, laneStart: Math.round(laneOrPosition), laneSpan: 1 });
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
              endUs: timeUs + 1_500_000,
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
    execute("修改音符", (draft) => {
      const note = draft.charts[activeDifficulty].notes.find((item) => item.id === id);
      if (note) updater(note);
    });
  },

  deleteSelected: () => {
    const { activeDifficulty, selectedIds, execute } = get();
    if (selectedIds.length === 0) return;
    const selected = new Set(selectedIds);
    execute(`删除 ${selectedIds.length} 个对象`, (draft) => {
      const chart = draft.charts[activeDifficulty];
      chart.notes = chart.notes.filter((note) => !selected.has(note.id));
      chart.events = chart.events.filter((event) => !selected.has(event.id));
    });
    set({ selectedIds: [] });
  },
}));

export function activeChart(state: Pick<EditorState, "bundle" | "activeDifficulty">): ChartV1 {
  return state.bundle.charts[state.activeDifficulty];
}

