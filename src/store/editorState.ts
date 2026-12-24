import type { Draft, Patch } from "immer";
import type { StateCreator } from "zustand";
import type {
  ControlEvent,
  ControlEventFocus,
  Difficulty,
  FlickDirection,
  LoopRange,
  NoteV1,
  ProjectBundleV1,
  Rational,
  SkyAreaEndpointRef,
  SkyHorizontalDenominator,
  TimelineObject,
  TimelineView,
  Tool,
} from "../core";

export interface HistoryEntry {
  label: string;
  patches: Patch[];
  inversePatches: Patch[];
  activeDifficultyBefore?: Difficulty;
  activeDifficultyAfter?: Difficulty;
}

export interface NoteEditGesture {
  label: string;
  before: ProjectBundleV1;
  activeDifficulty: Difficulty;
  selectedIds: string[];
  /** A segment-scoped SkyArea move translates only this segment and keeps the chain's time. */
  skyAreaSegmentId?: string;
  patches: Patch[];
  inversePatches: Patch[];
}

export interface EditorClipboard {
  notes: NoteV1[];
  events: ControlEvent[];
  anchorTimeUs: number;
}

export interface EditorAlert {
  title: string;
  message: string;
  detail?: string;
}

export type SelectionInspectorUpdate =
  | { kind: "time-offset"; deltaUs: number }
  | { kind: "horizontal-offset"; delta: number }
  | { kind: "ground-shape"; laneStart?: number; laneSpan?: number }
  | { kind: "hold-duration"; durationUs: number }
  | { kind: "flick-properties"; width?: Rational; direction?: FlickDirection };

export interface HistorySlice {
  past: HistoryEntry[];
  future: HistoryEntry[];
  dirty: boolean;
  execute: (
    label: string,
    recipe: (draft: Draft<ProjectBundleV1>) => void,
    nextActiveDifficulty?: Difficulty,
  ) => boolean;
  undo: () => void;
  redo: () => void;
}

export interface DocumentSlice {
  bundle?: ProjectBundleV1;
  activeDifficulty?: Difficulty;
  projectPath?: string;
  createProject: (difficulty: Difficulty, level: string, title: string) => void;
  createImportedProject: (bundle: ProjectBundleV1) => void;
  addDifficulty: (difficulty: Difficulty, level: string) => boolean;
  removeDifficulty: (difficulty: Difficulty) => boolean;
  loadProject: (bundle: ProjectBundleV1, projectPath?: string) => void;
  restoreAutosave: (bundle: ProjectBundleV1) => void;
  markSaved: (projectPath?: string, savedBundle?: ProjectBundleV1) => void;
  setActiveDifficulty: (difficulty: Difficulty) => void;
}

export interface SelectionSlice {
  tool: Tool;
  selectedIds: string[];
  timeRangeStartUs?: number;
  timeRangeEndUs?: number;
  timeRangePhase: "start" | "end";
  activeSkyAreaSegmentId?: string;
  /**
   * The single selected SkyArea whose selection is scoped to its active segment. Any other
   * selection, including a double-click, selects SkyAreas as a whole.
   */
  skyAreaSegmentScopeId?: string;
  noteEditGesture?: NoteEditGesture;
  clipboard?: EditorClipboard;
  alert?: EditorAlert;
  statusMessage: string;
  setTool: (tool: Tool) => void;
  setSelection: (ids: string[], skyAreaSegmentId?: string) => void;
  toggleSelection: (id: string, skyAreaSegmentId?: string) => void;
  setTimeRangeStart: (timeUs: number) => void;
  applyTimeRangeSelection: (startUs: number, endUs: number) => boolean;
  clearTimeRangeSelection: () => void;
  applySelectionInspectorUpdate: (update: SelectionInspectorUpdate) => boolean;
  setActiveSkyAreaSegment: (segmentId?: string) => void;
  /** Selects one SkyArea segment; moving the selection then translates only that segment. */
  selectSkyAreaSegment: (noteId: string, segmentId: string) => void;
  /** Selects every segment of a SkyArea so moving it translates the whole chain. */
  selectWholeSkyArea: (noteId: string, segmentId?: string) => void;
  showAlert: (title: string, message: string, detail?: string) => void;
  dismissAlert: () => void;
  setStatusMessage: (message: string) => void;
  addAt: (timeUs: number, laneOrPosition: number) => string | undefined;
  updateNote: (id: string, updater: (note: Draft<NoteV1>) => void) => void;
  appendSkyAreaSegment: (noteId: string) => string | undefined;
  removeSkyAreaSegment: (noteId: string, segmentId: string) => void;
  moveSkyAreaStart: (noteId: string, startUs: number) => void;
  setSkyAreaSegmentDuration: (noteId: string, segmentId: string, durationUs: number) => void;
  beginNoteEdit: (label: string) => boolean;
  /** Compatibility wrapper; movement applies to the current selection. */
  previewNoteMove: (noteId: string, deltaTimeUs: number, horizontalDelta: number) => void;
  previewSelectionMove: (deltaTimeUs: number, horizontalDelta: number) => void;
  previewGroundResize: (noteId: string, edge: "left" | "right", requestedBoundary: number) => void;
  /** A SkyArea target is required for SkyAreas and omitted for Flicks. */
  previewSkyResize: (
    noteId: string,
    edge: "left" | "right",
    requestedEdge: number,
    target?: SkyAreaEndpointRef,
  ) => void;
  /** Translates one SkyArea endpoint centre horizontally while keeping its width. */
  previewSkyAreaCenter: (noteId: string, target: SkyAreaEndpointRef, horizontalDelta: number) => void;
  previewSkyAreaSegmentEnd: (
    noteId: string,
    segmentId: string,
    requestedEndUs: number,
  ) => void;
  previewHoldEnd: (noteId: string, requestedEndUs: number) => void;
  commitNoteEdit: () => void;
  cancelNoteEdit: () => void;
  copySelected: () => boolean;
  cutSelected: () => boolean;
  pasteClipboard: () => boolean;
  mirrorSelected: () => boolean;
  mergeSelectedSkyAreas: () => boolean;
  splitSelectedSkyArea: () => boolean;
  deleteSelected: () => void;
}

export interface PlaybackSessionSlice {
  snapSubdivision: number;
  snapEnabled: boolean;
  skySnapEnabled: boolean;
  skySnapDenominator: SkyHorizontalDenominator;
  showGroundGrid: boolean;
  showSkyGrid: boolean;
  timelineView?: TimelineView;
  timelineCollapsed: boolean;
  loopRange?: LoopRange;
  loopEnabled: boolean;
  playbackRate: number;
  trackSpeed: number;
  hitSoundVolume: number;
  timingToolsExpanded: boolean;
  metronomeEnabled: boolean;
  metronomeVolume: number;
  waveformGain: number;
  controlEventFocus: ControlEventFocus;
  playing: boolean;
  setSnapSubdivision: (value: number) => void;
  setSnapEnabled: (enabled: boolean) => void;
  setSkySnapEnabled: (enabled: boolean) => void;
  setSkySnapDenominator: (value: number) => void;
  setShowGroundGrid: (showGroundGrid: boolean) => void;
  setShowSkyGrid: (showSkyGrid: boolean) => void;
  setTimelineView: (view?: TimelineView) => void;
  setTimelineCollapsed: (collapsed: boolean) => void;
  setLoopRange: (range?: LoopRange) => void;
  setLoopEnabled: (enabled: boolean) => void;
  alignBeatZeroToCurrentTime: () => boolean;
  navigateTimelineObject: (direction: -1 | 1) => TimelineObject | undefined;
  setPlaybackRate: (rate: number) => void;
  setTrackSpeed: (speed: number) => void;
  setHitSoundVolume: (volume: number) => void;
  setTimingToolsExpanded: (expanded: boolean) => void;
  setMetronomeEnabled: (enabled: boolean) => void;
  setMetronomeVolume: (volume: number) => void;
  setWaveformGain: (gain: number) => void;
  setControlEventFocus: (focus: ControlEventFocus) => void;
  setCurrentBpm: (bpm: number) => boolean;
  nudgeCurrentBpm: (deltaBpm: number) => boolean;
  nudgeBeatZero: (deltaUs: number) => boolean;
  nudgeBeatZeroSubdivision: (direction: -1 | 1) => boolean;
  insertTempoEventAtCurrentTime: (preferredBpm?: number) => string | undefined;
  setPlaying: (playing: boolean) => void;
}

export type EditorState = HistorySlice & DocumentSlice & SelectionSlice & PlaybackSessionSlice;
export type EditorSlice<T> = StateCreator<EditorState, [], [], T>;
