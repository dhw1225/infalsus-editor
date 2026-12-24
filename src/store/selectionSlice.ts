import { produceWithPatches, type Draft } from "immer";
import {
  canMergeSkyAreas,
  compareRational,
  createId,
  createSkyAreaNote,
  groundConflictWitnesses,
  isLegalGroundLaneRange,
  isSkyAreaNote,
  laneVisibleAt,
  mirroredNote,
  movedSkyAreaEndpointCenter,
  objectIdsInTimeRange,
  orderSkyAreasForMerge,
  quantizedSkyCenter,
  rational,
  rationalEquals,
  rationalFromFloat,
  projectBundleSchema,
  resizeGroundSpan,
  resizeSkyWidthSymmetric,
  selectionHorizontalMode,
  snapSkyPointToDenominator,
  splitSkyAreaAtSegment,
  TimingMap,
  type ChartV1,
  type ControlEvent,
  type NoteV1,
  type ProjectBundleV1,
  type SkyAreaNote,
} from "../core";
import { zhCN } from "../i18n/zh-CN";
import {
  chartOf,
  cloneClipboardSelection,
  introducesGroundConflict,
  isFlickNote,
  isGroundNote,
  selectionHorizontalDeltas,
  shiftNoteTime,
  skyAreaMoveSegmentId,
  translateControlEvent,
  translateNote,
} from "./editorStoreHelpers";
import type {
  EditorSlice,
  HistoryEntry,
  SelectionSlice,
} from "./editorState";
import { playbackPositionUs } from "./playbackPositionStore";

export const createSelectionSlice: EditorSlice<SelectionSlice> = (set, get) => ({
  tool: "select",
  selectedIds: [],
  timeRangeStartUs: undefined,
  timeRangeEndUs: undefined,
  timeRangePhase: "start",
  activeSkyAreaSegmentId: undefined,
  skyAreaSegmentScopeId: undefined,
  noteEditGesture: undefined,
  clipboard: undefined,
  alert: undefined,
  statusMessage: "请选择新建或打开工程",
  setTool: (tool) => set((state) => ({
    tool,
    timeRangePhase: tool === "time-range" && state.tool !== "time-range"
      ? "start"
      : state.timeRangePhase,
  })),
  setSelection: (selectedIds, activeSkyAreaSegmentId) => set({
    selectedIds: [...new Set(selectedIds)],
    activeSkyAreaSegmentId: new Set(selectedIds).size === 1 ? activeSkyAreaSegmentId : undefined,
    skyAreaSegmentScopeId: undefined,
  }),
  toggleSelection: (id, skyAreaSegmentId) => set((state) => {
    const selectedIds = state.selectedIds.includes(id)
      ? state.selectedIds.filter((selectedId) => selectedId !== id)
      : [...state.selectedIds, id];
    return {
      selectedIds,
      activeSkyAreaSegmentId: selectedIds.length === 1 && selectedIds[0] === id
        ? skyAreaSegmentId
        : undefined,
      skyAreaSegmentScopeId: undefined,
    };
  }),
  setTimeRangeStart: (timeUs) => set((state) => {
    if (!Number.isSafeInteger(Math.round(timeUs))) return state;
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
      || !Number.isSafeInteger(Math.round(startUs)) || !Number.isSafeInteger(Math.round(endUs))) return false;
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
      activeSkyAreaSegmentId: undefined,
      skyAreaSegmentScopeId: undefined,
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
    if (!state.bundle || !state.activeDifficulty || state.playing || state.noteEditGesture) return false;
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
        set({ statusMessage: "批量修改会导致地面按键轨道范围重叠，已拒绝" });
        return false;
      }
      return state.execute(label, (draft) => {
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
        if (!isLegalGroundLaneRange(candidate.laneStart, candidate.laneSpan)) return undefined;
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
        if (compareRational(update.width, rational(1, 100)) < 0
          || compareRational(update.width, rational(1)) > 0) return false;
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
          && !rationalEquals(next.width, note.width);
        const directionChanged = update.direction !== undefined && next.direction !== note.direction;
        return widthChanged || directionChanged;
      });
      if (!changed) return false;
      return commit("批量修改 Flick 属性", nextNotes, chart.events);
    }

    return false;
  },
  setActiveSkyAreaSegment: (activeSkyAreaSegmentId) => set({ activeSkyAreaSegmentId }),
  selectSkyAreaSegment: (noteId, segmentId) => set({
    selectedIds: [noteId],
    activeSkyAreaSegmentId: segmentId,
    skyAreaSegmentScopeId: noteId,
  }),
  selectWholeSkyArea: (noteId, segmentId) => set((state) => ({
    selectedIds: [noteId],
    activeSkyAreaSegmentId: segmentId
      ?? (state.selectedIds.length === 1 && state.selectedIds[0] === noteId
        ? state.activeSkyAreaSegmentId
        : undefined),
    skyAreaSegmentScopeId: undefined,
    statusMessage: "已选中整个 SkyArea，拖动将整体平移",
  })),
  showAlert: (title, message, detail) => set({ alert: { title, message, detail } }),
  dismissAlert: () => set({ alert: undefined }),
  setStatusMessage: (statusMessage) => set({ statusMessage }),

  addAt: (timeUs, laneOrPosition) => {
    const state = get();
    if (!state.bundle || !state.activeDifficulty) return undefined;
    const id = createId();
    const { tool, activeDifficulty } = state;
    const sourceChart = chartOf(state.bundle, activeDifficulty);
    const defaultDurationUs = new TimingMap(sourceChart).durationUsForBeats(timeUs, 1);
    const skyDenominator = state.skySnapEnabled ? state.skySnapDenominator : undefined;
    const targetLane = Math.round(laneOrPosition);
    const laneEventEnabled = tool === "lane"
      ? !laneVisibleAt(sourceChart.events, targetLane, timeUs)
      : undefined;
    if (tool === "tap" || tool === "hold") {
      const candidate: NoteV1 = tool === "tap"
        ? { id, type: "tap", timeUs, laneStart: Math.round(laneOrPosition), laneSpan: 1 }
        : { id, type: "hold", timeUs, durationUs: defaultDurationUs, laneStart: Math.round(laneOrPosition), laneSpan: 1 };
      const conflict = groundConflictWitnesses([...sourceChart.notes, candidate])
        .find((witness) => witness.includes(id));
      if (conflict) {
        const conflictId = conflict.find((itemId) => itemId !== id);
        set({
          selectedIds: conflictId ? [conflictId] : [],
          activeSkyAreaSegmentId: undefined,
          skyAreaSegmentScopeId: undefined,
          statusMessage: "该位置与已有地面按键轨道范围重叠",
        });
        return undefined;
      }
    }
    const committed = state.execute(`放置 ${zhCN.tools[tool]}`, (draft) => {
      const chart = chartOf(draft as ProjectBundleV1, activeDifficulty) as Draft<ChartV1>;
      switch (tool) {
        case "tap":
          chart.notes.push({ id, type: "tap", timeUs, laneStart: Math.round(laneOrPosition), laneSpan: 1 });
          break;
        case "hold":
          chart.notes.push({ id, type: "hold", timeUs, durationUs: defaultDurationUs, laneStart: Math.round(laneOrPosition), laneSpan: 1 });
          break;
        case "flick-left":
        case "flick-right": {
          const width = rationalFromFloat(0.18);
          const point = skyDenominator === undefined
            ? { center: quantizedSkyCenter(laneOrPosition, width), width }
            : snapSkyPointToDenominator(
              { center: quantizedSkyCenter(laneOrPosition, width), width },
              skyDenominator,
            );
          chart.notes.push({
            id,
            type: "flick",
            timeUs,
            center: point.center,
            width: point.width,
            direction: tool === "flick-left" ? "left" : "right",
          });
          break;
        }
        case "sky-area": {
          const center = Math.min(0.8, Math.max(0.2, laneOrPosition));
          const skyArea = createSkyAreaNote(id, timeUs, defaultDurationUs, center);
          if (skyDenominator !== undefined) {
            for (const segment of skyArea.segments) {
              segment.start = snapSkyPointToDenominator(segment.start, skyDenominator);
              segment.end = snapSkyPointToDenominator(segment.end, skyDenominator);
            }
          }
          chart.notes.push(skyArea);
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
    if (!committed || tool === "select") return undefined;
    set({ selectedIds: [id], skyAreaSegmentScopeId: undefined });
    return id;
  },

  updateNote: (id, updater) => {
    const state = get();
    if (!state.activeDifficulty || !state.bundle) return;
    const chart = state.bundle.charts[state.activeDifficulty];
    const index = chart?.notes.findIndex((item) => item.id === id) ?? -1;
    if (!chart || index < 0) return;
    const source = chart.notes[index];
    const candidate = structuredClone(source);
    updater(candidate as Draft<NoteV1>);
    // Only lane changes are checked, so an imported illegal range can still be retimed.
    if (isGroundNote(source) && isGroundNote(candidate)
      && (candidate.laneStart !== source.laneStart || candidate.laneSpan !== source.laneSpan)
      && !isLegalGroundLaneRange(candidate.laneStart, candidate.laneSpan)) {
      set({ statusMessage: "轨道或跨度超出地面按键范围，未修改" });
      return;
    }
    const nextNotes = chart.notes.map((note, noteIndex) => noteIndex === index ? candidate : note);
    if (introducesGroundConflict(chart.notes, nextNotes, new Set([id]))) {
      set({ statusMessage: "修改会导致地面按键轨道范围重叠，已拒绝" });
      return;
    }
    state.execute("修改音符", (draft) => {
      const targetChart = draft.charts[state.activeDifficulty!];
      if (targetChart) targetChart.notes[index] = candidate as Draft<NoteV1>;
    });
  },

  appendSkyAreaSegment: (noteId) => {
    const state = get();
    if (!state.bundle || !state.activeDifficulty) return undefined;
    const chart = chartOf(state.bundle, state.activeDifficulty);
    const note = chart.notes.find((item) => item.id === noteId);
    if (!note || !isSkyAreaNote(note)) return undefined;
    const last = note.segments.at(-1);
    if (!last) return undefined;
    const durationUs = new TimingMap(chart).durationUsForBeats(last.endUs, 1);
    const segmentId = createId();
    const committed = state.execute("追加 SkyArea 分段", (draft) => {
      const target = draft.charts[state.activeDifficulty!]?.notes.find((item) => item.id === noteId);
      if (!target || !isSkyAreaNote(target)) return;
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
    if (!committed) return undefined;
    set({ activeSkyAreaSegmentId: segmentId });
    return segmentId;
  },

  removeSkyAreaSegment: (noteId, segmentId) => {
    const state = get();
    if (!state.activeDifficulty) return;
    state.execute("删除 SkyArea 分段", (draft) => {
      const target = draft.charts[state.activeDifficulty!]?.notes.find((item) => item.id === noteId);
      if (!target || !isSkyAreaNote(target) || target.segments.length <= 1) return;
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

  moveSkyAreaStart: (noteId, startUs) => {
    const state = get();
    if (!state.activeDifficulty || !Number.isSafeInteger(Math.round(startUs))) return;
    state.execute("修改 SkyArea 起点", (draft) => {
      const target = draft.charts[state.activeDifficulty!]?.notes.find((item) => item.id === noteId);
      if (!target || !isSkyAreaNote(target) || !target.segments[0]) return;
      const deltaUs = Math.round(startUs) - target.segments[0].startUs;
      for (const segment of target.segments) {
        segment.startUs += deltaUs;
        segment.endUs += deltaUs;
      }
    });
  },

  setSkyAreaSegmentDuration: (noteId, segmentId, durationUs) => {
    const state = get();
    if (!state.activeDifficulty || !Number.isSafeInteger(Math.round(durationUs))) return;
    state.execute("修改 SkyArea 分段时长", (draft) => {
      const target = draft.charts[state.activeDifficulty!]?.notes.find((item) => item.id === noteId);
      if (!target || !isSkyAreaNote(target)) return;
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
    if (!state.bundle || !state.activeDifficulty || state.playing || state.noteEditGesture) return false;
    set({
      noteEditGesture: {
        label,
        before: state.bundle,
        activeDifficulty: state.activeDifficulty,
        selectedIds: [...state.selectedIds],
        skyAreaSegmentId: skyAreaMoveSegmentId(state.bundle.charts[state.activeDifficulty]?.notes ?? [], state),
        patches: [],
        inversePatches: [],
      },
    });
    return true;
  },

  previewSelectionMove: (deltaTimeUs, horizontalDelta) => set((state) => {
    const gesture = state.noteEditGesture;
    if (!gesture || !Number.isSafeInteger(Math.round(deltaTimeUs))) return state;
    const sourceChart = gesture.before.charts[gesture.activeDifficulty];
    if (!sourceChart) return state;
    const selected = new Set(gesture.selectedIds);
    const sourceNotes = sourceChart.notes.filter((note) => selected.has(note.id));
    const sourceEvents = sourceChart.events.filter((event) => selected.has(event.id));
    if (sourceNotes.length + sourceEvents.length === 0) return state;
    const segmentScope = gesture.skyAreaSegmentId;
    const requestedDeltaTimeUs = Math.round(deltaTimeUs);
    // A segment keeps its chain's time; only a whole SkyArea selection moves through time.
    const safeDeltaTimeUs = segmentScope === undefined ? requestedDeltaTimeUs : 0;
    // Aligned SKY movement is always whole grid steps; less than half a step keeps the source.
    const skyDenominator = state.skySnapEnabled ? state.skySnapDenominator : undefined;
    const { groundDelta, skyDelta } = selectionHorizontalDeltas(
      sourceNotes,
      sourceEvents,
      horizontalDelta,
      skyDenominator,
      segmentScope,
    );
    const [bundle, patches, inversePatches] = produceWithPatches(gesture.before, (draft) => {
      const chart = draft.charts[gesture.activeDifficulty];
      if (!chart) return;
      for (const target of chart.notes) {
        if (!selected.has(target.id)) continue;
        translateNote(
          target as unknown as NoteV1,
          safeDeltaTimeUs,
          groundDelta,
          skyDelta,
          skyDenominator,
          segmentScope,
        );
      }
      for (const target of chart.events) {
        if (!selected.has(target.id)) continue;
        translateControlEvent(target as unknown as ControlEvent, safeDeltaTimeUs, groundDelta);
      }
    });
    const nextChart = bundle.charts[gesture.activeDifficulty];
    if (nextChart && introducesGroundConflict(sourceChart.notes, nextChart.notes, selected)) {
      return { ...state, statusMessage: "移动会导致地面按键轨道范围重叠，已保留最后的合法位置" };
    }
    return {
      bundle,
      noteEditGesture: { ...gesture, patches, inversePatches },
      ...(segmentScope !== undefined && requestedDeltaTimeUs !== 0
        ? { statusMessage: "分段选择只水平移动当前段；双击 SkyArea 选中整体后可移动时间" }
        : {}),
    };
  }),

  previewNoteMove: (noteId, deltaTimeUs, horizontalDelta) => {
    const state = get();
    if (!state.selectedIds.includes(noteId)) {
      set({ selectedIds: [noteId], activeSkyAreaSegmentId: undefined, skyAreaSegmentScopeId: undefined });
    }
    get().previewSelectionMove(deltaTimeUs, horizontalDelta);
  },

  previewGroundResize: (noteId, edge, requestedBoundary) => set((state) => {
    const gesture = state.noteEditGesture;
    if (!gesture) return state;
    const sourceChart = gesture.before.charts[gesture.activeDifficulty];
    if (!sourceChart) return state;
    const source = sourceChart.notes.find((note) => note.id === noteId);
    if (!source || !isGroundNote(source)) return state;
    const resized = resizeGroundSpan(source, edge, requestedBoundary);
    if (!resized) return state;
    // Returning to the original span must also clear the previous preview's patches.
    if (resized.laneStart === source.laneStart && resized.laneSpan === source.laneSpan) {
      if (gesture.patches.length === 0) return state;
      return {
        bundle: gesture.before,
        noteEditGesture: { ...gesture, patches: [], inversePatches: [] },
      };
    }
    const [bundle, patches, inversePatches] = produceWithPatches(gesture.before, (draft) => {
      const target = draft.charts[gesture.activeDifficulty]?.notes.find((note) => note.id === noteId);
      if (!target || (target.type !== "tap" && target.type !== "hold")) return;
      target.laneStart = resized.laneStart;
      target.laneSpan = resized.laneSpan;
    });
    const nextChart = bundle.charts[gesture.activeDifficulty];
    if (nextChart && introducesGroundConflict(sourceChart.notes, nextChart.notes, new Set([noteId]))) {
      return { ...state, statusMessage: "宽度调整会导致地面按键轨道范围重叠，已保留最后的合法宽度" };
    }
    return {
      bundle,
      noteEditGesture: { ...gesture, patches, inversePatches },
    };
  }),

  previewSkyResize: (noteId, edge, requestedEdge, target) => set((state) => {
    const gesture = state.noteEditGesture;
    if (!gesture) return state;
    const skyDenominator = state.skySnapEnabled ? state.skySnapDenominator : undefined;
    const source = gesture.before.charts[gesture.activeDifficulty]?.notes.find((note) => note.id === noteId);
    if (!source || (source.type !== "flick" && !isSkyAreaNote(source))) return state;
    const [bundle, patches, inversePatches] = produceWithPatches(gesture.before, (draft) => {
      const draftNote = draft.charts[gesture.activeDifficulty]?.notes.find((note) => note.id === noteId);
      if (!draftNote || draftNote.type !== source.type) return;
      if (draftNote.type === "flick" && source.type === "flick") {
        const resized = resizeSkyWidthSymmetric(
          { center: source.center, width: source.width },
          edge,
          requestedEdge,
          undefined,
          skyDenominator,
        );
        draftNote.center = resized.center;
        draftNote.width = resized.width;
        return;
      }
      if (!isSkyAreaNote(draftNote) || !isSkyAreaNote(source) || !target) return;
      const sourcePoint = source.segments.find((segment) => segment.id === target.segmentId)?.[target.endpoint];
      const targetSegment = draftNote.segments.find((segment) => segment.id === target.segmentId);
      if (!sourcePoint || !targetSegment) return;
      // Only the handled endpoint changes; the other side of a join keeps its own geometry.
      targetSegment[target.endpoint] = resizeSkyWidthSymmetric(
        sourcePoint,
        edge,
        requestedEdge,
        undefined,
        skyDenominator,
      );
    });
    return {
      bundle,
      noteEditGesture: { ...gesture, patches, inversePatches },
    };
  }),

  previewSkyAreaCenter: (noteId, target, horizontalDelta) => set((state) => {
    const gesture = state.noteEditGesture;
    if (!gesture || !Number.isFinite(horizontalDelta)) return state;
    const source = gesture.before.charts[gesture.activeDifficulty]?.notes.find((note) => note.id === noteId);
    if (!source || !isSkyAreaNote(source)) return state;
    const sourcePoint = source.segments.find((segment) => segment.id === target.segmentId)?.[target.endpoint];
    if (!sourcePoint) return state;
    const skyDenominator = state.skySnapEnabled ? state.skySnapDenominator : undefined;
    const center = movedSkyAreaEndpointCenter(sourcePoint, horizontalDelta, skyDenominator);
    const [bundle, patches, inversePatches] = produceWithPatches(gesture.before, (draft) => {
      if (center === sourcePoint.center) return;
      const draftNote = draft.charts[gesture.activeDifficulty]?.notes.find((note) => note.id === noteId);
      const targetSegment = draftNote && isSkyAreaNote(draftNote)
        ? draftNote.segments.find((segment) => segment.id === target.segmentId)
        : undefined;
      if (!targetSegment) return;
      targetSegment[target.endpoint].center = center;
    });
    return {
      bundle,
      noteEditGesture: { ...gesture, patches, inversePatches },
    };
  }),

  previewSkyAreaSegmentEnd: (noteId, segmentId, requestedEndUs) => set((state) => {
    const gesture = state.noteEditGesture;
    if (!gesture || !Number.isSafeInteger(Math.round(requestedEndUs))) return state;
    const source = gesture.before.charts[gesture.activeDifficulty]?.notes.find((note) => note.id === noteId);
    if (!source || !isSkyAreaNote(source)) return state;
    const sourceIndex = source.segments.findIndex((segment) => segment.id === segmentId);
    if (sourceIndex < 0) return state;
    const sourceSegment = source.segments[sourceIndex];
    const nextEndUs = Math.max(sourceSegment.startUs + 1, Math.round(requestedEndUs));
    const deltaUs = nextEndUs - sourceSegment.endUs;
    const [bundle, patches, inversePatches] = produceWithPatches(gesture.before, (draft) => {
      const target = draft.charts[gesture.activeDifficulty]?.notes.find((note) => note.id === noteId);
      if (!target || !isSkyAreaNote(target)) return;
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

  previewHoldEnd: (noteId, requestedEndUs) => set((state) => {
    const gesture = state.noteEditGesture;
    if (!gesture || !Number.isSafeInteger(Math.round(requestedEndUs))) return state;
    const sourceChart = gesture.before.charts[gesture.activeDifficulty];
    const source = sourceChart?.notes.find((note) => note.id === noteId);
    if (!sourceChart || source?.type !== "hold") return state;
    const durationUs = Math.max(source.timeUs + 1, Math.round(requestedEndUs)) - source.timeUs;
    const [bundle, patches, inversePatches] = produceWithPatches(gesture.before, (draft) => {
      const target = draft.charts[gesture.activeDifficulty]?.notes.find((note) => note.id === noteId);
      if (target?.type === "hold") target.durationUs = durationUs;
    });
    const nextChart = bundle.charts[gesture.activeDifficulty];
    if (nextChart && introducesGroundConflict(sourceChart.notes, nextChart.notes, new Set([noteId]))) {
      return { ...state, statusMessage: "时长调整会导致地面按键轨道范围重叠，已保留最后的合法时长" };
    }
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
    if (!projectBundleSchema.safeParse(state.bundle).success) {
      return {
        bundle: gesture.before,
        noteEditGesture: undefined,
        statusMessage: "编辑结果超出安全持久化范围，已取消",
      };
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
    const committed = state.execute(`剪切 ${selected.size} 个对象`, (draft) => {
      const target = draft.charts[state.activeDifficulty!];
      if (!target) return;
      target.notes = target.notes.filter((note) => !selected.has(note.id));
      target.events = target.events.filter((event) => !selected.has(event.id));
    });
    if (!committed) return false;
    set({ clipboard, selectedIds: [], activeSkyAreaSegmentId: undefined, skyAreaSegmentScopeId: undefined });
    return true;
  },

  pasteClipboard: () => {
    const state = get();
    if (state.playing || state.noteEditGesture || !state.bundle || !state.activeDifficulty || !state.clipboard) return false;
    const chart = state.bundle.charts[state.activeDifficulty];
    if (!chart) return false;
    const deltaTimeUs = Math.round(playbackPositionUs() - state.clipboard.anchorTimeUs);
    const notes = state.clipboard.notes.map((source) => {
      const note = structuredClone(source);
      note.id = createId();
      shiftNoteTime(note, deltaTimeUs);
      if (isSkyAreaNote(note)) {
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
      set({ statusMessage: "粘贴会导致地面按键轨道范围重叠，已拒绝" });
      return false;
    }
    const committed = state.execute(`粘贴 ${notes.length + events.length} 个对象`, (draft) => {
      const target = draft.charts[state.activeDifficulty!];
      if (!target) return;
      target.notes.push(...notes as Draft<NoteV1>[]);
      target.events.push(...events as Draft<ControlEvent>[]);
    });
    if (!committed) return false;
    set({
      selectedIds: [...notes.map((note) => note.id), ...events.map((event) => event.id)],
      activeSkyAreaSegmentId: undefined,
      skyAreaSegmentScopeId: undefined,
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
      set({ statusMessage: "镜像会导致地面按键轨道范围重叠，已拒绝" });
      return false;
    }
    const committed = state.execute(`镜像 ${selectedNotes.length} 个按键`, (draft) => {
      const target = draft.charts[state.activeDifficulty!];
      if (!target) return;
      target.notes = nextNotes as Draft<NoteV1>[];
    });
    if (!committed) return false;
    if (normalizedUnknownCode) {
      state.showAlert(
        "Flick 方向码已规范化",
        "镜像包含未知原生 Flick 方向码；该值已转换为镜像后的标准 4/16 方向码，可通过撤销恢复。",
      );
    }
    return true;
  },

  splitSelectedSkyArea: () => {
    const state = get();
    if (state.playing) {
      set({ statusMessage: "播放中无法拆分 SkyArea" });
      return false;
    }
    if (state.noteEditGesture) {
      set({ statusMessage: "当前编辑手势完成前无法拆分 SkyArea" });
      return false;
    }
    if (!state.bundle || !state.activeDifficulty || state.selectedIds.length !== 1) {
      set({ statusMessage: "请选择一个多段 SkyArea 后再拆分" });
      return false;
    }
    const chart = state.bundle.charts[state.activeDifficulty];
    if (!chart) {
      set({ statusMessage: "当前难度没有可拆分的谱面" });
      return false;
    }
    const note = chart.notes.find((item) => item.id === state.selectedIds[0]);
    if (!note || !isSkyAreaNote(note) || note.segments.length <= 1) {
      set({ statusMessage: "只有包含多个分段的 SkyArea 可以拆分" });
      return false;
    }
    const segmentId = state.activeSkyAreaSegmentId;
    const segmentIndex = segmentId === undefined
      ? -1
      : note.segments.findIndex((segment) => segment.id === segmentId);
    if (segmentIndex <= 0) {
      set({ statusMessage: "请选择第二段或之后的 SkyArea 分段再拆分" });
      return false;
    }
    const newNoteId = createId();
    const split = splitSkyAreaAtSegment(note, segmentId!, newNoteId);
    if (!split) {
      set({ statusMessage: "无法在当前 SkyArea 分段位置拆分" });
      return false;
    }
    const nextNotes = chart.notes.flatMap((item) => item.id === note.id
      ? [split.before, split.after]
      : [item]);
    const committed = state.execute("拆分 SkyArea", (draft) => {
      const target = draft.charts[state.activeDifficulty!];
      if (!target) return;
      target.notes = nextNotes as Draft<NoteV1>[];
    });
    if (!committed) return false;
    set({
      selectedIds: [split.after.id],
      activeSkyAreaSegmentId: split.after.segments[0]?.id,
      skyAreaSegmentScopeId: undefined,
    });
    return true;
  },

  mergeSelectedSkyAreas: () => {
    const state = get();
    if (state.playing || state.noteEditGesture || !state.bundle || !state.activeDifficulty
      || state.selectedIds.length < 2) return false;
    const chart = state.bundle.charts[state.activeDifficulty];
    if (!chart) return false;
    const selected = new Set(state.selectedIds);
    const selectedNotes = chart.notes.filter((note) => selected.has(note.id));
    if (selectedNotes.length !== selected.size || selectedNotes.some((note) => !isSkyAreaNote(note))) {
      set({ statusMessage: "只能合并 SkyArea 对象" });
      return false;
    }
    const skyAreas = selectedNotes.filter((note): note is SkyAreaNote => isSkyAreaNote(note));
    const ordered = orderSkyAreasForMerge(skyAreas);
    const timing = new TimingMap(chart);
    if (!canMergeSkyAreas(ordered, timing)) {
      set({ statusMessage: "SkyArea 必须按时间连接容差相连，且连接处水平范围相交" });
      return false;
    }

    const survivor = ordered[0];
    const selectedNoteIds = new Set(ordered.map((note) => note.id));
    const mergedSegments = ordered
      .flatMap((note) => note.segments.map((segment) => structuredClone(segment)))
      .sort((left, right) => left.startUs < right.startUs ? -1 : left.startUs > right.startUs ? 1 : 0);
    const merged: SkyAreaNote = {
      ...structuredClone(survivor),
      segments: mergedSegments,
    };
    const nextNotes = chart.notes.flatMap((note) => {
      if (note.id === survivor.id) return [merged];
      if (selectedNoteIds.has(note.id)) return [];
      return [note];
    });
    const committed = state.execute("合并 SkyArea", (draft) => {
      const target = draft.charts[state.activeDifficulty!];
      if (!target) return;
      target.notes = nextNotes as Draft<NoteV1>[];
    });
    if (!committed) return false;
    set({ selectedIds: [survivor.id], activeSkyAreaSegmentId: undefined, skyAreaSegmentScopeId: undefined });
    return true;
  },

  deleteSelected: () => {
    const { activeDifficulty, selectedIds, execute, noteEditGesture, playing } = get();
    if (playing || noteEditGesture || !activeDifficulty || selectedIds.length === 0) return;
    const selected = new Set(selectedIds);
    const deleted = execute(`删除 ${selectedIds.length} 个对象`, (draft) => {
      const chart = draft.charts[activeDifficulty];
      if (!chart) return;
      chart.notes = chart.notes.filter((note) => !selected.has(note.id));
      chart.events = chart.events.filter((event) => !selected.has(event.id));
    });
    if (deleted) set({ selectedIds: [], activeSkyAreaSegmentId: undefined, skyAreaSegmentScopeId: undefined });
  },
});
