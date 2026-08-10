import {
  applyPatches,
  enablePatches,
  produceWithPatches,
  type Draft,
  type Patch,
} from "immer";
import { create } from "zustand";
import {
  loadHitSoundVolume,
  saveHitSoundVolume,
} from "../audio/hitSoundPreferences";
import {
  createEmptyProject,
  createEmptyChart,
  createId,
  DEFAULT_TRACK_SPEED,
  DIFFICULTIES,
  clampedGroundTranslation,
  clampedSkyTranslation,
  firstGroundOverlap,
  mirroredNote,
  laneVisibleAt,
  noteSkyBounds,
  normalizePlaybackRate,
  normalizeTrackSpeed,
  adjacentTimelineObject,
  objectIdsInTimeRange,
  rationalFromFloat,
  rationalToNumber,
  resizeSkyPoint,
  selectionHorizontalMode,
  translatedSkyCenter,
  timelineObjects,
  timelineObjectLabel,
  TimingMap,
} from "../core";
import type {
  ChartV1,
  ControlEvent,
  Difficulty,
  FlickDirection,
  LoopRange,
  NoteV1,
  ProjectBundleV1,
  Rational,
  TimelineObject,
  TimelineView,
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

interface NoteEditGesture {
  label: string;
  before: ProjectBundleV1;
  activeDifficulty: Difficulty;
  selectedIds: string[];
  patches: Patch[];
  inversePatches: Patch[];
}

interface EditorClipboard {
  notes: NoteV1[];
  events: ControlEvent[];
  anchorTimeUs: number;
}

export interface EditorAlert {
  title: string;
  message: string;
}

export type SelectionInspectorUpdate =
  | { kind: "time-offset"; deltaUs: number }
  | { kind: "horizontal-offset"; delta: number }
  | { kind: "ground-shape"; laneStart?: number; laneSpan?: number }
  | { kind: "hold-duration"; durationUs: number }
  | { kind: "flick-properties"; width?: Rational; direction?: FlickDirection };

interface EditorState {
  bundle?: ProjectBundleV1;
  activeDifficulty?: Difficulty;
  tool: Tool;
  selectedIds: string[];
  timeRangeStartUs?: number;
  timeRangeEndUs?: number;
  timeRangePhase: "start" | "end";
  activeFieldSegmentId?: string;
  noteEditGesture?: NoteEditGesture;
  clipboard?: EditorClipboard;
  snapSubdivision: number;
  snapEnabled: boolean;
  showGroundGrid: boolean;
  showSkyGrid: boolean;
  timelineView?: TimelineView;
  timelineCollapsed: boolean;
  loopRange?: LoopRange;
  loopEnabled: boolean;
  currentTimeUs: number;
  playbackRate: number;
  trackSpeed: number;
  hitSoundVolume: number;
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
  createProject: (difficulty: Difficulty, level: string, title: string) => void;
  createImportedProject: (bundle: ProjectBundleV1) => void;
  addDifficulty: (difficulty: Difficulty, level: string) => boolean;
  removeDifficulty: (difficulty: Difficulty) => boolean;
  loadProject: (bundle: ProjectBundleV1, projectPath?: string) => void;
  markSaved: (projectPath?: string) => void;
  setActiveDifficulty: (difficulty: Difficulty) => void;
  setTool: (tool: Tool) => void;
  setSelection: (ids: string[], fieldSegmentId?: string) => void;
  toggleSelection: (id: string, fieldSegmentId?: string) => void;
  setTimeRangeStart: (timeUs: number) => void;
  applyTimeRangeSelection: (startUs: number, endUs: number) => boolean;
  clearTimeRangeSelection: () => void;
  applySelectionInspectorUpdate: (update: SelectionInspectorUpdate) => boolean;
  setActiveFieldSegment: (segmentId?: string) => void;
  setSnapSubdivision: (value: number) => void;
  setSnapEnabled: (enabled: boolean) => void;
  setShowGroundGrid: (showGroundGrid: boolean) => void;
  setShowSkyGrid: (showSkyGrid: boolean) => void;
  setTimelineView: (view?: TimelineView) => void;
  setTimelineCollapsed: (collapsed: boolean) => void;
  setLoopRange: (range?: LoopRange) => void;
  setLoopEnabled: (enabled: boolean) => void;
  alignBeatZeroToCurrentTime: () => boolean;
  navigateTimelineObject: (direction: -1 | 1) => TimelineObject | undefined;
  setCurrentTimeUs: (timeUs: number) => void;
  setPlaybackRate: (rate: number) => void;
  setTrackSpeed: (speed: number) => void;
  setHitSoundVolume: (volume: number) => void;
  setPlaying: (playing: boolean) => void;
  showAlert: (title: string, message: string) => void;
  dismissAlert: () => void;
  setStatusMessage: (message: string) => void;
  addAt: (timeUs: number, laneOrPosition: number) => string | undefined;
  updateNote: (id: string, updater: (note: Draft<NoteV1>) => void) => void;
  appendFieldSegment: (noteId: string) => string | undefined;
  removeFieldSegment: (noteId: string, segmentId: string) => void;
  moveFieldStart: (noteId: string, startUs: number) => void;
  setFieldSegmentDuration: (noteId: string, segmentId: string, durationUs: number) => void;
  beginNoteEdit: (label: string) => boolean;
  /** Compatibility wrapper; movement applies to the current selection. */
  previewNoteMove: (noteId: string, deltaTimeUs: number, horizontalDelta: number) => void;
  previewSelectionMove: (deltaTimeUs: number, horizontalDelta: number) => void;
  previewSkyResize: (
    noteId: string,
    edge: "left" | "right",
    requestedEdge: number,
    segmentId?: string,
    endpoint?: "start" | "end",
  ) => void;
  previewFieldSegmentEnd: (
    noteId: string,
    segmentId: string,
    requestedEndUs: number,
  ) => void;
  commitNoteEdit: () => void;
  cancelNoteEdit: () => void;
  copySelected: () => boolean;
  cutSelected: () => boolean;
  pasteClipboard: () => boolean;
  mirrorSelected: () => boolean;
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

function objectTimeUs(item: NoteV1 | ControlEvent): number {
  return item.type === "field"
    ? (item.segments.length > 0 ? Math.min(...item.segments.map((segment) => segment.startUs)) : 0)
    : item.timeUs;
}

function introducesGroundConflict(
  before: readonly NoteV1[],
  after: readonly NoteV1[],
  changedIds: ReadonlySet<string>,
): boolean {
  const beforeById = new Map(before.map((note) => [note.id, note]));
  const ground = after.filter(
    (note): note is Extract<NoteV1, { type: "tap" | "hold" }> => note.type === "tap" || note.type === "hold",
  );
  for (const changed of ground.filter((note) => changedIds.has(note.id))) {
    for (const other of ground) {
      if (changed.id === other.id || !firstGroundOverlap([changed, other])) continue;
      const previousChanged = beforeById.get(changed.id);
      const previousOther = beforeById.get(other.id);
      const existedBefore = previousChanged && previousOther
        ? firstGroundOverlap([previousChanged, previousOther]) !== undefined
        : false;
      if (!existedBefore) return true;
    }
  }
  return false;
}

function cloneClipboardSelection(chart: ChartV1, selectedIds: readonly string[]): EditorClipboard | undefined {
  const selected = new Set(selectedIds);
  const notes = chart.notes.filter((note) => selected.has(note.id)).map((note) => structuredClone(note));
  const events = chart.events.filter((event) => selected.has(event.id)).map((event) => structuredClone(event));
  if (notes.length + events.length === 0) return undefined;
  return {
    notes,
    events,
    anchorTimeUs: Math.min(...[...notes, ...events].map(objectTimeUs)),
  };
}

function shiftNoteTime(note: NoteV1, deltaTimeUs: number): void {
  if (note.type === "field") {
    for (const segment of note.segments) {
      segment.startUs += deltaTimeUs;
      segment.endUs += deltaTimeUs;
    }
  } else {
    note.timeUs += deltaTimeUs;
  }
}

type GroundNote = Extract<NoteV1, { type: "tap" | "hold" }>;
type FlickNote = Extract<NoteV1, { type: "flick" }>;

function isGroundNote(note: NoteV1): note is GroundNote {
  return note.type === "tap" || note.type === "hold";
}

function isFlickNote(note: NoteV1): note is FlickNote {
  return note.type === "flick";
}

function selectionHorizontalDeltas(
  notes: readonly NoteV1[],
  events: readonly ControlEvent[],
  requestedDelta: number,
): { groundDelta: number; skyDelta: number } {
  const groundNotes = notes.filter(
    (note): note is Extract<NoteV1, { type: "tap" | "hold" }> => note.type === "tap" || note.type === "hold",
  );
  const skyNotes = notes.filter(
    (note): note is Extract<NoteV1, { type: "flick" | "field" }> => note.type === "flick" || note.type === "field",
  );
  const laneEvents = events.filter(
    (event): event is Extract<ControlEvent, { type: "lane-visibility" }> => event.type === "lane-visibility",
  );
  const horizontalMode = selectionHorizontalMode(notes, events);
  return {
    groundDelta: horizontalMode === "ground"
      ? clampedGroundTranslation(groundNotes, requestedDelta, laneEvents.map((event) => event.lane))
      : 0,
    skyDelta: horizontalMode === "sky" && skyNotes.length > 0
      ? clampedSkyTranslation(skyNotes.flatMap(noteSkyBounds), requestedDelta)
      : 0,
  };
}

function translateNote(
  note: NoteV1,
  deltaTimeUs: number,
  groundDelta: number,
  skyDelta: number,
): void {
  shiftNoteTime(note, deltaTimeUs);
  if (groundDelta === 0 && skyDelta === 0) return;
  if (note.type === "tap" || note.type === "hold") {
    note.laneStart += groundDelta;
  } else if (note.type === "flick") {
    note.center = translatedSkyCenter(note.center, skyDelta);
  } else {
    for (const segment of note.segments) {
      segment.start.center = translatedSkyCenter(segment.start.center, skyDelta);
      segment.end.center = translatedSkyCenter(segment.end.center, skyDelta);
    }
  }
}

function translateControlEvent(
  event: ControlEvent,
  deltaTimeUs: number,
  groundDelta: number,
): void {
  event.timeUs += deltaTimeUs;
  if (event.type === "lane-visibility") event.lane += groundDelta;
}

export const useEditorStore = create<EditorState>((set, get) => ({
  bundle: undefined,
  activeDifficulty: undefined,
  tool: "select",
  selectedIds: [],
  timeRangeStartUs: undefined,
  timeRangeEndUs: undefined,
  timeRangePhase: "start",
  activeFieldSegmentId: undefined,
  noteEditGesture: undefined,
  snapSubdivision: 4,
  snapEnabled: true,
  showGroundGrid: true,
  showSkyGrid: false,
  timelineView: undefined,
  timelineCollapsed: false,
  loopRange: undefined,
  loopEnabled: false,
  currentTimeUs: 0,
  playbackRate: 1,
  trackSpeed: DEFAULT_TRACK_SPEED,
  hitSoundVolume: loadHitSoundVolume(),
  playing: false,
  alert: undefined,
  past: [],
  future: [],
  dirty: false,
  statusMessage: "请选择新建或打开工程",

  execute: (label, recipe, nextActiveDifficulty) => set((state) => {
    if (!state.bundle || state.noteEditGesture) return state;
    const [candidate, patches, inversePatches] = produceWithPatches(state.bundle, recipe);
    if (patches.length === 0) return state;
    const [bundle, metadataPatches, metadataInversePatches] = produceWithPatches(candidate, (draft) => {
      draft.manifest.metadata.updatedAt = new Date().toISOString();
    });
    const activeDifficultyAfter = validActiveDifficulty(bundle, nextActiveDifficulty ?? state.activeDifficulty);
    return {
      bundle,
      activeDifficulty: activeDifficultyAfter,
      past: [...state.past, {
        label,
        patches: [...patches, ...metadataPatches],
        inversePatches: [...metadataInversePatches, ...inversePatches],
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
      timeRangeStartUs: undefined,
      timeRangeEndUs: undefined,
      timeRangePhase: "start",
      activeFieldSegmentId: undefined,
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
      timeRangeStartUs: undefined,
      timeRangeEndUs: undefined,
      timeRangePhase: "start",
      activeFieldSegmentId: undefined,
      past: [...state.past, entry],
      future: state.future.slice(1),
      dirty: true,
      statusMessage: `重做：${entry.label}`,
    };
  }),

  createProject: (difficulty, level, title) => set({
    bundle: createEmptyProject(difficulty, level, title),
    activeDifficulty: difficulty,
    selectedIds: [],
    timeRangeStartUs: undefined,
    timeRangeEndUs: undefined,
    timeRangePhase: "start",
    activeFieldSegmentId: undefined,
    noteEditGesture: undefined,
    timelineView: undefined,
    timelineCollapsed: false,
    loopRange: undefined,
    loopEnabled: false,
    currentTimeUs: 0,
    playing: false,
    past: [],
    future: [],
    dirty: true,
    projectPath: undefined,
    statusMessage: "已新建工程",
  }),

  createImportedProject: (bundle) => set({
    bundle,
    activeDifficulty: firstDifficulty(bundle),
    selectedIds: [],
    timeRangeStartUs: undefined,
    timeRangeEndUs: undefined,
    timeRangePhase: "start",
    activeFieldSegmentId: undefined,
    noteEditGesture: undefined,
    timelineView: undefined,
    timelineCollapsed: false,
    loopRange: undefined,
    loopEnabled: false,
    currentTimeUs: 0,
    playing: false,
    past: [],
    future: [],
    dirty: true,
    projectPath: undefined,
    statusMessage: "Imported native chart as a new project",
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
        chartFile: `${difficulty}.spc`,
        level,
        editorExtensions: { offsetUs: chart.baseTiming.offsetUs, laneVisibility: [] },
      });
      sortChartReferences(draft);
    }, difficulty);
    set({
      selectedIds: [],
      timeRangeStartUs: undefined,
      timeRangeEndUs: undefined,
      timeRangePhase: "start",
      activeFieldSegmentId: undefined,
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
    state.execute(`移除 ${difficulty.toUpperCase()} 难度`, (draft) => {
      delete draft.charts[difficulty];
      draft.manifest.charts = draft.manifest.charts.filter(
        (reference) => reference.difficulty !== difficulty,
      );
    }, nextDifficulty);
    set({
      selectedIds: [],
      timeRangeStartUs: undefined,
      timeRangeEndUs: undefined,
      timeRangePhase: "start",
      activeFieldSegmentId: undefined,
    });
    return true;
  },

  loadProject: (bundle, projectPath) => set({
    bundle,
    activeDifficulty: firstDifficulty(bundle),
    selectedIds: [],
    timeRangeStartUs: undefined,
    timeRangeEndUs: undefined,
    timeRangePhase: "start",
    activeFieldSegmentId: undefined,
    noteEditGesture: undefined,
    timelineView: undefined,
    timelineCollapsed: false,
    loopRange: undefined,
    loopEnabled: false,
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
      ? {
        activeDifficulty,
        selectedIds: [],
        timeRangeStartUs: undefined,
        timeRangeEndUs: undefined,
        timeRangePhase: "start",
        activeFieldSegmentId: undefined,
      }
      : state
  )),
  setTool: (tool) => set((state) => ({
    tool,
    timeRangePhase: tool === "time-range" && state.tool !== "time-range"
      ? "start"
      : state.timeRangePhase,
  })),
  setSelection: (selectedIds, activeFieldSegmentId) => set({
    selectedIds: [...new Set(selectedIds)],
    activeFieldSegmentId: new Set(selectedIds).size === 1 ? activeFieldSegmentId : undefined,
  }),
  toggleSelection: (id, fieldSegmentId) => set((state) => {
    const selectedIds = state.selectedIds.includes(id)
      ? state.selectedIds.filter((selectedId) => selectedId !== id)
      : [...state.selectedIds, id];
    return {
      selectedIds,
      activeFieldSegmentId: selectedIds.length === 1 && selectedIds[0] === id
        ? fieldSegmentId
        : undefined,
    };
  }),
  setTimeRangeStart: (timeUs) => set((state) => {
    if (!Number.isFinite(timeUs)) return state;
    return {
      timeRangeStartUs: Math.round(timeUs),
      timeRangeEndUs: undefined,
      timeRangePhase: "end",
      statusMessage: "已设置范围起点，请设置终点",
    };
  }),
  applyTimeRangeSelection: (startUs, endUs) => {
    const state = get();
    if (!state.bundle || !state.activeDifficulty
      || !Number.isFinite(startUs) || !Number.isFinite(endUs)) return false;
    const chart = state.bundle.charts[state.activeDifficulty];
    if (!chart) return false;
    const lower = Math.round(Math.min(startUs, endUs));
    const upper = Math.round(Math.max(startUs, endUs));
    const selectedIds = objectIdsInTimeRange(chart.notes, chart.events, lower, upper);
    set({
      tool: "select",
      timeRangeStartUs: lower,
      timeRangeEndUs: upper,
      timeRangePhase: "start",
      selectedIds,
      activeFieldSegmentId: undefined,
      statusMessage: selectedIds.length > 0
        ? `时间范围内已选择 ${selectedIds.length} 个对象`
        : "时间范围内未找到对象",
    });
    return true;
  },
  clearTimeRangeSelection: () => set({
    timeRangeStartUs: undefined,
    timeRangeEndUs: undefined,
    timeRangePhase: "start",
  }),
  applySelectionInspectorUpdate: (update) => {
    const state = get();
    if (!state.bundle || !state.activeDifficulty || state.noteEditGesture) return false;
    const chart = state.bundle.charts[state.activeDifficulty];
    if (!chart || state.selectedIds.length === 0) return false;

    const selected = new Set(state.selectedIds);
    const selectedNotes = chart.notes.filter((note) => selected.has(note.id));
    const selectedEvents = chart.events.filter((event) => selected.has(event.id));
    if (selectedNotes.length + selectedEvents.length === 0) return false;

    const commit = (
      label: string,
      nextNotes: readonly NoteV1[],
      nextEvents: readonly ControlEvent[],
    ): boolean => {
      if (introducesGroundConflict(chart.notes, nextNotes, selected)) {
        set({ statusMessage: "批量修改会导致地面按键重叠，已拒绝" });
        return false;
      }
      state.execute(label, (draft) => {
        const targetChart = draft.charts[state.activeDifficulty!];
        if (!targetChart) return;
        const notesById = new Map(nextNotes.map((note) => [note.id, note]));
        const eventsById = new Map(nextEvents.map((event) => [event.id, event]));
        for (let index = 0; index < targetChart.notes.length; index += 1) {
          const target = targetChart.notes[index];
          const replacement = notesById.get(target.id);
          if (replacement && selected.has(target.id)) {
            targetChart.notes[index] = replacement as Draft<NoteV1>;
          }
        }
        for (let index = 0; index < targetChart.events.length; index += 1) {
          const target = targetChart.events[index];
          const replacement = eventsById.get(target.id);
          if (replacement && selected.has(target.id)) {
            targetChart.events[index] = replacement as Draft<ControlEvent>;
          }
        }
      });
      return true;
    };

    if (update.kind === "time-offset") {
      if (!Number.isFinite(update.deltaUs)) return false;
      const deltaUs = Math.round(update.deltaUs);
      if (deltaUs === 0) return false;
      const nextNotes = chart.notes.map((note) => {
        if (!selected.has(note.id)) return note;
        const candidate = structuredClone(note);
        translateNote(candidate, deltaUs, 0, 0);
        return candidate;
      });
      const nextEvents = chart.events.map((event) => {
        if (!selected.has(event.id)) return event;
        const candidate = structuredClone(event);
        translateControlEvent(candidate, deltaUs, 0);
        return candidate;
      });
      return commit(`批量移动 ${selectedNotes.length + selectedEvents.length} 个对象`, nextNotes, nextEvents);
    }

    if (update.kind === "horizontal-offset") {
      if (!Number.isFinite(update.delta)) return false;
      const horizontalMode = selectionHorizontalMode(selectedNotes, selectedEvents);
      if (horizontalMode === "none") {
        set({ statusMessage: "当前选区不支持横向批量编辑" });
        return false;
      }
      const { groundDelta, skyDelta } = selectionHorizontalDeltas(
        selectedNotes,
        selectedEvents,
        update.delta,
      );
      if (groundDelta === 0 && skyDelta === 0) {
        set({ statusMessage: "横向偏移超出可用范围，未修改" });
        return false;
      }
      const nextNotes = chart.notes.map((note) => {
        if (!selected.has(note.id)) return note;
        const candidate = structuredClone(note);
        translateNote(candidate, 0, groundDelta, skyDelta);
        return candidate;
      });
      const nextEvents = chart.events.map((event) => {
        if (!selected.has(event.id)) return event;
        const candidate = structuredClone(event);
        translateControlEvent(candidate, 0, groundDelta);
        return candidate;
      });
      return commit(`横向调整 ${selectedNotes.length + selectedEvents.length} 个对象`, nextNotes, nextEvents);
    }

    if (update.kind === "ground-shape") {
      if (selectedEvents.length > 0 || selectedNotes.length !== state.selectedIds.length
        || selectedNotes.some((note) => note.type !== "tap" && note.type !== "hold")
        || (update.laneStart === undefined && update.laneSpan === undefined)) return false;
      const laneStart = update.laneStart === undefined ? undefined : Math.round(update.laneStart);
      const laneSpan = update.laneSpan === undefined ? undefined : Math.round(update.laneSpan);
      if ((laneStart !== undefined && !Number.isFinite(laneStart))
        || (laneSpan !== undefined && !Number.isFinite(laneSpan))) return false;
      const nextNotes = chart.notes.map((note) => {
        if (!selected.has(note.id)) return note;
        if (!isGroundNote(note)) return note;
        const candidate = structuredClone(note);
        if (laneStart !== undefined) candidate.laneStart = laneStart;
        if (laneSpan !== undefined) candidate.laneSpan = laneSpan;
        const span = candidate.laneSpan;
        const minimumLane = span === 1 ? 0 : 1;
        const maximumLane = span === 1 ? 5 : 5 - span;
        if (!Number.isInteger(span) || span < 1 || span > 4
          || candidate.laneStart < minimumLane || candidate.laneStart > maximumLane) return undefined;
        return candidate;
      });
      if (nextNotes.some((note) => note === undefined)) {
        set({ statusMessage: "轨道或跨度超出地面按键范围，未修改" });
        return false;
      }
      const safeNextNotes = nextNotes.filter((note): note is NoteV1 => note !== undefined);
      const changed = selectedNotes.some((note) => {
        const next = safeNextNotes.find((candidate) => candidate.id === note.id);
        if (!next || !isGroundNote(next) || !isGroundNote(note)) return false;
        return next.laneStart !== note.laneStart || next.laneSpan !== note.laneSpan;
      });
      if (!changed) return false;
      return commit("批量修改地面按键属性", safeNextNotes, chart.events);
    }

    if (update.kind === "hold-duration") {
      if (!Number.isFinite(update.durationUs) || update.durationUs <= 0
        || selectedEvents.length > 0 || selectedNotes.length !== state.selectedIds.length
        || selectedNotes.some((note) => note.type !== "hold")) return false;
      const durationUs = Math.round(update.durationUs);
      if (durationUs <= 0) return false;
      const nextNotes = chart.notes.map((note) => {
        if (!selected.has(note.id)) return note;
        const candidate = structuredClone(note) as Extract<NoteV1, { type: "hold" }>;
        candidate.durationUs = durationUs;
        return candidate;
      });
      if (selectedNotes.every((note) => note.type === "hold" && note.durationUs === durationUs)) return false;
      return commit("批量修改 Hold 时长", nextNotes, chart.events);
    }

    if (update.kind === "flick-properties") {
      if (selectedEvents.length > 0 || selectedNotes.length !== state.selectedIds.length
        || selectedNotes.some((note) => note.type !== "flick")
        || (update.width === undefined && update.direction === undefined)) return false;
      if (update.width !== undefined) {
        const width = rationalToNumber(update.width);
        if (!Number.isFinite(width) || width < 0.01 || width > 1) return false;
      }
      if (update.direction !== undefined && update.direction !== "left" && update.direction !== "right") return false;
      const nextNotes = chart.notes.map((note) => {
        if (!selected.has(note.id)) return note;
        if (!isFlickNote(note)) return note;
        const candidate = structuredClone(note);
        if (update.width !== undefined) candidate.width = structuredClone(update.width);
        if (update.direction !== undefined) candidate.direction = update.direction;
        return candidate;
      });
      const changed = selectedNotes.some((note) => {
        const next = nextNotes.find((candidate) => candidate.id === note.id);
        if (!next || !isFlickNote(next) || !isFlickNote(note)) return false;
        const widthChanged = update.width !== undefined
          && rationalToNumber(next.width) !== rationalToNumber(note.width);
        const directionChanged = update.direction !== undefined && next.direction !== note.direction;
        return widthChanged || directionChanged;
      });
      if (!changed) return false;
      return commit("批量修改 Flick 属性", nextNotes, chart.events);
    }

    return false;
  },
  setActiveFieldSegment: (activeFieldSegmentId) => set({ activeFieldSegmentId }),
  setSnapSubdivision: (snapSubdivision) => set({ snapSubdivision }),
  setSnapEnabled: (snapEnabled) => set({ snapEnabled }),
  setShowGroundGrid: (showGroundGrid) => set({ showGroundGrid }),
  setShowSkyGrid: (showSkyGrid) => set({ showSkyGrid }),
  setTimelineView: (timelineView) => set((state) => {
    if (timelineView === undefined) return { timelineView: undefined };
    if (!Number.isFinite(timelineView.startUs) || !Number.isFinite(timelineView.endUs)
      || timelineView.endUs <= timelineView.startUs) return state;
    return {
      timelineView: {
        startUs: Math.round(timelineView.startUs),
        endUs: Math.round(timelineView.endUs),
      },
    };
  }),
  setTimelineCollapsed: (timelineCollapsed) => set({ timelineCollapsed }),
  setLoopRange: (loopRange) => set((state) => {
    if (loopRange === undefined) return { loopRange: undefined, loopEnabled: false };
    if (!Number.isFinite(loopRange.startUs) || !Number.isFinite(loopRange.endUs)
      || loopRange.endUs - loopRange.startUs < 10_000) return state;
    return {
      loopRange: {
        startUs: Math.round(loopRange.startUs),
        endUs: Math.round(loopRange.endUs),
      },
    };
  }),
  setLoopEnabled: (loopEnabled) => set((state) => (
    loopEnabled && !state.loopRange ? state : { loopEnabled }
  )),
  alignBeatZeroToCurrentTime: () => {
    const state = get();
    if (!state.bundle || !state.activeDifficulty || state.playing) return false;
    const chart = state.bundle.charts[state.activeDifficulty];
    if (!chart) return false;
    const offsetUs = Math.round(state.currentTimeUs);
    if (chart.baseTiming.offsetUs === offsetUs) return false;
    state.execute("将第 1 拍对齐当前时间", (draft) => {
      const target = draft.charts[state.activeDifficulty!];
      if (target) target.baseTiming.offsetUs = offsetUs;
    });
    return true;
  },
  navigateTimelineObject: (direction) => {
    const state = get();
    if (!state.bundle || !state.activeDifficulty) return undefined;
    const chart = state.bundle.charts[state.activeDifficulty];
    if (!chart) return undefined;
    const target = adjacentTimelineObject(
      timelineObjects(chart),
      state.currentTimeUs,
      state.selectedIds,
      direction,
    );
    if (!target) return undefined;
    set({
      selectedIds: [target.id],
      activeFieldSegmentId: undefined,
      statusMessage: `${direction < 0 ? "上一个" : "下一个"}对象：${timelineObjectLabel(target.kind)}`,
    });
    return target;
  },
  setCurrentTimeUs: (currentTimeUs) => set({ currentTimeUs: Math.max(-5_000_000, Math.round(currentTimeUs)) }),
  setPlaybackRate: (playbackRate) => set((state) => {
    const normalized = normalizePlaybackRate(playbackRate);
    return normalized === undefined || normalized === state.playbackRate
      ? state
      : { playbackRate: normalized };
  }),
  setTrackSpeed: (trackSpeed) => set({ trackSpeed: normalizeTrackSpeed(trackSpeed) }),
  setHitSoundVolume: (hitSoundVolume) => set({
    hitSoundVolume: saveHitSoundVolume(hitSoundVolume),
  }),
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
    const targetLane = Math.round(laneOrPosition);
    const laneEventEnabled = tool === "lane"
      ? !laneVisibleAt(sourceChart.events, targetLane, timeUs)
      : undefined;
    if (tool === "tap" || tool === "hold") {
      const candidate: NoteV1 = tool === "tap"
        ? { id, type: "tap", timeUs, laneStart: Math.round(laneOrPosition), laneSpan: 1 }
        : { id, type: "hold", timeUs, durationUs: defaultDurationUs, laneStart: Math.round(laneOrPosition), laneSpan: 1 };
      const conflict = sourceChart.notes.find((note) => firstGroundOverlap([note, candidate]));
      if (conflict) {
        set({
          selectedIds: [conflict.id],
          activeFieldSegmentId: undefined,
          statusMessage: "该位置已有重叠的地面按键",
        });
        return undefined;
      }
    }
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
              leftEasing: "linear",
              rightEasing: "linear",
            }],
          });
          break;
        }
        case "tempo":
          chart.events.push({
            id, type: "tempo", timeUs,
            bpmMicro: chart.baseTiming.bpmMicro,
            beats: { ...chart.baseTiming.beats },
          });
          break;
        case "scroll":
          chart.events.push({ id, type: "scroll-speed", timeUs, multiplierMicro: 1_000_000 });
          break;
        case "lane":
          chart.events.push({
            id,
            type: "lane-visibility",
            timeUs,
            lane: targetLane,
            enabled: laneEventEnabled ?? false,
          });
          break;
        default:
          return;
      }
    });
    if (tool !== "select") set({ selectedIds: [id] });
    return tool === "select" ? undefined : id;
  },

  updateNote: (id, updater) => {
    const state = get();
    if (!state.activeDifficulty || !state.bundle) return;
    const chart = state.bundle.charts[state.activeDifficulty];
    const index = chart?.notes.findIndex((item) => item.id === id) ?? -1;
    if (!chart || index < 0) return;
    const candidate = structuredClone(chart.notes[index]);
    updater(candidate as Draft<NoteV1>);
    const nextNotes = chart.notes.map((note, noteIndex) => noteIndex === index ? candidate : note);
    if (introducesGroundConflict(chart.notes, nextNotes, new Set([id]))) {
      set({ statusMessage: "修改会导致地面按键重叠，已拒绝" });
      return;
    }
    state.execute("修改音符", (draft) => {
      const targetChart = draft.charts[state.activeDifficulty!];
      if (targetChart) targetChart.notes[index] = candidate as Draft<NoteV1>;
    });
  },

  appendFieldSegment: (noteId) => {
    const state = get();
    if (!state.bundle || !state.activeDifficulty) return undefined;
    const chart = chartOf(state.bundle, state.activeDifficulty);
    const note = chart.notes.find((item) => item.id === noteId);
    if (note?.type !== "field") return undefined;
    const last = note.segments.at(-1);
    if (!last) return undefined;
    const durationUs = new TimingMap(chart).durationUsForBeats(last.endUs, 1);
    const segmentId = createId();
    state.execute("追加 SkyArea 分段", (draft) => {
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
        leftEasing: "linear",
        rightEasing: "linear",
      });
    });
    set({ activeFieldSegmentId: segmentId });
    return segmentId;
  },

  removeFieldSegment: (noteId, segmentId) => {
    const state = get();
    if (!state.activeDifficulty) return;
    state.execute("删除 SkyArea 分段", (draft) => {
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
    state.execute("修改 SkyArea 起点", (draft) => {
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
    state.execute("修改 SkyArea 分段时长", (draft) => {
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

  beginNoteEdit: (label) => {
    const state = get();
    if (!state.bundle || !state.activeDifficulty || state.noteEditGesture) return false;
    set({
      noteEditGesture: {
        label,
        before: state.bundle,
        activeDifficulty: state.activeDifficulty,
        selectedIds: [...state.selectedIds],
        patches: [],
        inversePatches: [],
      },
    });
    return true;
  },

  previewSelectionMove: (deltaTimeUs, horizontalDelta) => set((state) => {
    const gesture = state.noteEditGesture;
    if (!gesture) return state;
    const sourceChart = gesture.before.charts[gesture.activeDifficulty];
    if (!sourceChart) return state;
    const selected = new Set(gesture.selectedIds);
    const sourceNotes = sourceChart.notes.filter((note) => selected.has(note.id));
    const sourceEvents = sourceChart.events.filter((event) => selected.has(event.id));
    if (sourceNotes.length + sourceEvents.length === 0) return state;
    const safeDeltaTimeUs = Math.round(deltaTimeUs);
    const { groundDelta, skyDelta } = selectionHorizontalDeltas(
      sourceNotes,
      sourceEvents,
      horizontalDelta,
    );
    const [bundle, patches, inversePatches] = produceWithPatches(gesture.before, (draft) => {
      const chart = draft.charts[gesture.activeDifficulty];
      if (!chart) return;
      for (const target of chart.notes) {
        if (!selected.has(target.id)) continue;
        translateNote(target as unknown as NoteV1, safeDeltaTimeUs, groundDelta, skyDelta);
      }
      for (const target of chart.events) {
        if (!selected.has(target.id)) continue;
        translateControlEvent(target as unknown as ControlEvent, safeDeltaTimeUs, groundDelta);
      }
    });
    const nextChart = bundle.charts[gesture.activeDifficulty];
    if (nextChart && introducesGroundConflict(sourceChart.notes, nextChart.notes, selected)) {
      return { ...state, statusMessage: "移动会导致地面按键重叠，已保留最后的合法位置" };
    }
    return {
      bundle,
      noteEditGesture: { ...gesture, patches, inversePatches },
    };
  }),

  previewNoteMove: (noteId, deltaTimeUs, horizontalDelta) => {
    const state = get();
    if (!state.selectedIds.includes(noteId)) set({ selectedIds: [noteId], activeFieldSegmentId: undefined });
    get().previewSelectionMove(deltaTimeUs, horizontalDelta);
  },

  previewSkyResize: (noteId, edge, requestedEdge, segmentId, endpoint) => set((state) => {
    const gesture = state.noteEditGesture;
    if (!gesture) return state;
    const source = gesture.before.charts[gesture.activeDifficulty]?.notes.find((note) => note.id === noteId);
    if (source?.type !== "flick" && source?.type !== "field") return state;
    const [bundle, patches, inversePatches] = produceWithPatches(gesture.before, (draft) => {
      const target = draft.charts[gesture.activeDifficulty]?.notes.find((note) => note.id === noteId);
      if (!target || target.type !== source.type) return;
      if (target.type === "flick" && source.type === "flick") {
        const resized = resizeSkyPoint(
          { center: source.center, width: source.width },
          edge,
          requestedEdge,
        );
        target.center = resized.center;
        target.width = resized.width;
        return;
      }
      if (target.type !== "field" || source.type !== "field" || !segmentId || !endpoint) return;
      const sourceSegment = source.segments.find((segment) => segment.id === segmentId);
      const targetSegment = target.segments.find((segment) => segment.id === segmentId);
      if (!sourceSegment || !targetSegment) return;
      targetSegment[endpoint] = resizeSkyPoint(sourceSegment[endpoint], edge, requestedEdge);
    });
    return {
      bundle,
      noteEditGesture: { ...gesture, patches, inversePatches },
    };
  }),

  previewFieldSegmentEnd: (noteId, segmentId, requestedEndUs) => set((state) => {
    const gesture = state.noteEditGesture;
    if (!gesture || !Number.isFinite(requestedEndUs)) return state;
    const source = gesture.before.charts[gesture.activeDifficulty]?.notes.find((note) => note.id === noteId);
    if (source?.type !== "field") return state;
    const sourceIndex = source.segments.findIndex((segment) => segment.id === segmentId);
    if (sourceIndex < 0) return state;
    const sourceSegment = source.segments[sourceIndex];
    const nextEndUs = Math.max(sourceSegment.startUs + 1, Math.round(requestedEndUs));
    const deltaUs = nextEndUs - sourceSegment.endUs;
    const [bundle, patches, inversePatches] = produceWithPatches(gesture.before, (draft) => {
      const target = draft.charts[gesture.activeDifficulty]?.notes.find((note) => note.id === noteId);
      if (target?.type !== "field") return;
      const targetIndex = target.segments.findIndex((segment) => segment.id === segmentId);
      if (targetIndex < 0) return;
      target.segments[targetIndex].endUs = nextEndUs;
      for (let suffixIndex = targetIndex + 1; suffixIndex < target.segments.length; suffixIndex += 1) {
        target.segments[suffixIndex].startUs += deltaUs;
        target.segments[suffixIndex].endUs += deltaUs;
      }
    });
    return {
      bundle,
      noteEditGesture: { ...gesture, patches, inversePatches },
    };
  }),

  commitNoteEdit: () => set((state) => {
    const gesture = state.noteEditGesture;
    if (!gesture || !state.bundle) return state;
    if (gesture.patches.length === 0) {
      return { bundle: gesture.before, noteEditGesture: undefined };
    }
    const [bundle, metadataPatches, metadataInversePatches] = produceWithPatches(state.bundle, (draft) => {
      draft.manifest.metadata.updatedAt = new Date().toISOString();
    });
    const entry: HistoryEntry = {
      label: gesture.label,
      patches: [...gesture.patches, ...metadataPatches],
      inversePatches: [...metadataInversePatches, ...gesture.inversePatches],
      activeDifficultyBefore: gesture.activeDifficulty,
      activeDifficultyAfter: gesture.activeDifficulty,
    };
    return {
      bundle,
      noteEditGesture: undefined,
      past: [...state.past, entry].slice(-200),
      future: [],
      dirty: true,
      statusMessage: gesture.label,
    };
  }),

  cancelNoteEdit: () => set((state) => state.noteEditGesture
    ? { bundle: state.noteEditGesture.before, noteEditGesture: undefined, statusMessage: "已取消编辑" }
    : state),

  copySelected: () => {
    const state = get();
    if (!state.bundle || !state.activeDifficulty) return false;
    const chart = state.bundle.charts[state.activeDifficulty];
    if (!chart) return false;
    const clipboard = cloneClipboardSelection(chart, state.selectedIds);
    if (!clipboard) return false;
    set({ clipboard, statusMessage: `已复制 ${clipboard.notes.length + clipboard.events.length} 个对象` });
    return true;
  },

  cutSelected: () => {
    const state = get();
    if (state.playing || state.noteEditGesture || !state.bundle || !state.activeDifficulty) return false;
    const chart = state.bundle.charts[state.activeDifficulty];
    if (!chart) return false;
    const clipboard = cloneClipboardSelection(chart, state.selectedIds);
    if (!clipboard) return false;
    const selected = new Set(state.selectedIds);
    state.execute(`剪切 ${selected.size} 个对象`, (draft) => {
      const target = draft.charts[state.activeDifficulty!];
      if (!target) return;
      target.notes = target.notes.filter((note) => !selected.has(note.id));
      target.events = target.events.filter((event) => !selected.has(event.id));
    });
    set({ clipboard, selectedIds: [], activeFieldSegmentId: undefined });
    return true;
  },

  pasteClipboard: () => {
    const state = get();
    if (state.playing || state.noteEditGesture || !state.bundle || !state.activeDifficulty || !state.clipboard) return false;
    const chart = state.bundle.charts[state.activeDifficulty];
    if (!chart) return false;
    const deltaTimeUs = Math.round(state.currentTimeUs - state.clipboard.anchorTimeUs);
    const notes = state.clipboard.notes.map((source) => {
      const note = structuredClone(source);
      note.id = createId();
      shiftNoteTime(note, deltaTimeUs);
      if (note.type === "field") {
        note.nativeGroupId = undefined;
        for (const segment of note.segments) segment.id = createId();
      }
      return note;
    });
    const events = state.clipboard.events.map((source) => ({
      ...structuredClone(source),
      id: createId(),
      timeUs: source.timeUs + deltaTimeUs,
    }));
    if (introducesGroundConflict(chart.notes, [...chart.notes, ...notes], new Set(notes.map((note) => note.id)))) {
      set({ statusMessage: "粘贴会导致地面按键重叠，已拒绝" });
      return false;
    }
    state.execute(`粘贴 ${notes.length + events.length} 个对象`, (draft) => {
      const target = draft.charts[state.activeDifficulty!];
      if (!target) return;
      target.notes.push(...notes as Draft<NoteV1>[]);
      target.events.push(...events as Draft<ControlEvent>[]);
    });
    set({
      selectedIds: [...notes.map((note) => note.id), ...events.map((event) => event.id)],
      activeFieldSegmentId: undefined,
    });
    return true;
  },

  mirrorSelected: () => {
    const state = get();
    if (state.playing || state.noteEditGesture || !state.bundle || !state.activeDifficulty || state.selectedIds.length === 0) {
      return false;
    }
    const chart = state.bundle.charts[state.activeDifficulty];
    if (!chart) return false;
    const selected = new Set(state.selectedIds);
    if (chart.events.some((event) => selected.has(event.id))) return false;
    const selectedNotes = chart.notes.filter((note) => selected.has(note.id));
    if (selectedNotes.length !== selected.size) return false;
    const normalizedUnknownCode = selectedNotes.some(
      (note) => note.type === "flick" && note.nativeCode !== undefined && ![4, 16].includes(note.nativeCode),
    );
    const nextNotes = chart.notes.map((note) => selected.has(note.id) ? mirroredNote(note) : note);
    if (introducesGroundConflict(chart.notes, nextNotes, selected)) {
      set({ statusMessage: "镜像会导致地面按键重叠，已拒绝" });
      return false;
    }
    state.execute(`镜像 ${selectedNotes.length} 个按键`, (draft) => {
      const target = draft.charts[state.activeDifficulty!];
      if (!target) return;
      target.notes = nextNotes as Draft<NoteV1>[];
    });
    if (normalizedUnknownCode) {
      state.showAlert(
        "Flick 方向码已规范化",
        "镜像包含未知原生 Flick 方向码；该值已转换为镜像后的标准 4/16 方向码，可通过撤销恢复。",
      );
    }
    return true;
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
    set({ selectedIds: [], activeFieldSegmentId: undefined });
  },
}));

export function activeChart(
  state: Pick<EditorState, "bundle" | "activeDifficulty">,
): ChartV1 | undefined {
  return state.activeDifficulty ? state.bundle?.charts[state.activeDifficulty] : undefined;
}
