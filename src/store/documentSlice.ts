import {
  createEmptyChart,
  createEmptyProject,
  DIFFICULTIES,
} from "../core";
import {
  chartOf,
  firstDifficulty,
  sortChartReferences,
} from "./editorStoreHelpers";
import type { DocumentSlice, EditorSlice } from "./editorState";
import { setPlaybackPositionUs } from "./playbackPositionStore";

export const createDocumentSlice: EditorSlice<DocumentSlice> = (set, get) => ({
  bundle: undefined,
  activeDifficulty: undefined,
  projectPath: undefined,
  createProject: (difficulty, level, title) => {
    setPlaybackPositionUs(0);
    set({
      bundle: createEmptyProject(difficulty, level, title),
      activeDifficulty: difficulty,
      selectedIds: [],
      timeRangeStartUs: undefined,
      timeRangeEndUs: undefined,
      timeRangePhase: "start",
      activeSkyAreaSegmentId: undefined,
      noteEditGesture: undefined,
      timelineView: undefined,
      timelineCollapsed: false,
      loopRange: undefined,
      loopEnabled: false,
      timingToolsExpanded: true,
      metronomeEnabled: false,
      waveformGain: 1,
      controlEventFocus: "all",
      playing: false,
      past: [],
      future: [],
      dirty: true,
      projectPath: undefined,
      statusMessage: "已新建工程",
    });
  },

  createImportedProject: (bundle) => {
    setPlaybackPositionUs(0);
    set({
      bundle,
      activeDifficulty: firstDifficulty(bundle),
      selectedIds: [],
      timeRangeStartUs: undefined,
      timeRangeEndUs: undefined,
      timeRangePhase: "start",
      activeSkyAreaSegmentId: undefined,
      noteEditGesture: undefined,
      timelineView: undefined,
      timelineCollapsed: false,
      loopRange: undefined,
      loopEnabled: false,
      timingToolsExpanded: true,
      metronomeEnabled: false,
      waveformGain: 1,
      controlEventFocus: "all",
      playing: false,
      past: [],
      future: [],
      dirty: true,
      projectPath: undefined,
      statusMessage: "Imported native chart as a new project",
    });
  },

  addDifficulty: (difficulty, level) => {
    const state = get();
    if (!state.bundle || !state.activeDifficulty || state.bundle.charts[difficulty]) return false;
    const sourceTiming = chartOf(state.bundle, state.activeDifficulty).baseTiming;
    const committed = state.execute(`添加 ${difficulty.toUpperCase()} 难度`, (draft) => {
      const chart = createEmptyChart(difficulty, sourceTiming.bpmMicro / 1_000_000, level);
      chart.baseTiming = { ...sourceTiming };
      draft.charts[difficulty] = chart;
      draft.manifest.charts.push({
        difficulty,
        chartFile: `${difficulty}.spc`,
        level,
        editorExtensions: { offsetUs: chart.baseTiming.offsetUs, laneVisibility: [] },
      });
      sortChartReferences(draft);
    }, difficulty);
    if (!committed) return false;
    set({
      selectedIds: [],
      timeRangeStartUs: undefined,
      timeRangeEndUs: undefined,
      timeRangePhase: "start",
      activeSkyAreaSegmentId: undefined,
    });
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
    const committed = state.execute(`移除 ${difficulty.toUpperCase()} 难度`, (draft) => {
      delete draft.charts[difficulty];
      draft.manifest.charts = draft.manifest.charts.filter(
        (reference) => reference.difficulty !== difficulty,
      );
    }, nextDifficulty);
    if (!committed) return false;
    set({
      selectedIds: [],
      timeRangeStartUs: undefined,
      timeRangeEndUs: undefined,
      timeRangePhase: "start",
      activeSkyAreaSegmentId: undefined,
    });
    return true;
  },

  loadProject: (bundle, projectPath) => {
    setPlaybackPositionUs(0);
    set({
      bundle,
      activeDifficulty: firstDifficulty(bundle),
      selectedIds: [],
      timeRangeStartUs: undefined,
      timeRangeEndUs: undefined,
      timeRangePhase: "start",
      activeSkyAreaSegmentId: undefined,
      noteEditGesture: undefined,
      timelineView: undefined,
      timelineCollapsed: false,
      loopRange: undefined,
      loopEnabled: false,
      timingToolsExpanded: true,
      metronomeEnabled: false,
      waveformGain: 1,
      controlEventFocus: "all",
      playing: false,
      past: [],
      future: [],
      dirty: false,
      projectPath,
      statusMessage: "工程已打开",
    });
  },

  restoreAutosave: (bundle) => {
    setPlaybackPositionUs(0);
    set({
      bundle,
      activeDifficulty: firstDifficulty(bundle),
      selectedIds: [],
      timeRangeStartUs: undefined,
      timeRangeEndUs: undefined,
      timeRangePhase: "start",
      activeSkyAreaSegmentId: undefined,
      noteEditGesture: undefined,
      timelineView: undefined,
      timelineCollapsed: false,
      loopRange: undefined,
      loopEnabled: false,
      timingToolsExpanded: true,
      metronomeEnabled: false,
      waveformGain: 1,
      controlEventFocus: "all",
      playing: false,
      past: [],
      future: [],
      dirty: true,
      projectPath: undefined,
      statusMessage: "已恢复自动保存数据；请正式保存工程",
    });
  },

  markSaved: (projectPath, savedBundle) => set((state) => {
    if (savedBundle
      && state.bundle?.manifest.projectId !== savedBundle.manifest.projectId) return state;
    const savedSnapshotIsCurrent = savedBundle === undefined || state.bundle === savedBundle;
    return {
      dirty: savedSnapshotIsCurrent ? false : state.dirty,
      projectPath: projectPath ?? state.projectPath,
      statusMessage: savedSnapshotIsCurrent
        ? "工程已保存"
        : "已保存快照；仍有后续修改未保存",
    };
  }),
  setActiveDifficulty: (activeDifficulty) => set((state) => (
    state.bundle?.charts[activeDifficulty]
      ? {
        activeDifficulty,
        selectedIds: [],
        timeRangeStartUs: undefined,
        timeRangeEndUs: undefined,
        timeRangePhase: "start",
        activeSkyAreaSegmentId: undefined,
      }
      : state
  )),
});
