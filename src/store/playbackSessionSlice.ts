import {
  DEFAULT_TRACK_SPEED,
  adjacentTimelineObject,
  normalizePlaybackRate,
  normalizeTrackSpeed,
  timelineObjectLabel,
  timelineObjects,
} from "../core";
import {
  loadHitSoundVolume,
  saveHitSoundVolume,
} from "../audio/hitSoundPreferences";
import { chartOf } from "./editorStoreHelpers";
import type { EditorSlice, PlaybackSessionSlice } from "./editorState";
import { playbackPositionUs } from "./playbackPositionStore";

export const createPlaybackSessionSlice: EditorSlice<PlaybackSessionSlice> = (set, get) => ({
  snapSubdivision: 4,
  snapEnabled: true,
  showGroundGrid: true,
  showSkyGrid: false,
  timelineView: undefined,
  timelineCollapsed: false,
  loopRange: undefined,
  loopEnabled: false,
  playbackRate: 1,
  trackSpeed: DEFAULT_TRACK_SPEED,
  hitSoundVolume: loadHitSoundVolume(),
  playing: false,
  setSnapSubdivision: (snapSubdivision) => set({ snapSubdivision }),
  setSnapEnabled: (snapEnabled) => set({ snapEnabled }),
  setShowGroundGrid: (showGroundGrid) => set({ showGroundGrid }),
  setShowSkyGrid: (showSkyGrid) => set({ showSkyGrid }),
  setTimelineView: (timelineView) => set((state) => {
    if (timelineView === undefined) {
      return state.timelineView === undefined ? state : { timelineView: undefined };
    }
    if (!Number.isFinite(timelineView.startUs) || !Number.isFinite(timelineView.endUs)
      || timelineView.endUs <= timelineView.startUs) return state;
    const startUs = Math.round(timelineView.startUs);
    const endUs = Math.round(timelineView.endUs);
    if (state.timelineView?.startUs === startUs && state.timelineView.endUs === endUs) return state;
    return {
      timelineView: {
        startUs,
        endUs,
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
    const offsetUs = Math.round(playbackPositionUs());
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
      playbackPositionUs(),
      state.selectedIds,
      direction,
    );
    if (!target) return undefined;
    set({
      selectedIds: [target.id],
      activeSkyAreaSegmentId: undefined,
      statusMessage: `${direction < 0 ? "上一个" : "下一个"}对象：${timelineObjectLabel(target.kind)}`,
    });
    return target;
  },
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
});
