import {
  DEFAULT_SKY_HORIZONTAL_DENOMINATOR,
  DEFAULT_TRACK_SPEED,
  adjacentTimelineObject,
  createId,
  normalizePlaybackRate,
  normalizeSkyHorizontalDenominator,
  normalizeTrackSpeed,
  tempoSourceAt,
  TimingMap,
  timelineObjectLabel,
  timelineObjects,
} from "../core";
import {
  DEFAULT_HIT_SOUND_VOLUME,
  normalizeHitSoundVolume,
} from "../audio/hitSoundPreferences";
import {
  DEFAULT_METRONOME_VOLUME,
  normalizeMetronomeVolume,
} from "../audio/metronomePreferences";
import type { EditorSlice, PlaybackSessionSlice } from "./editorState";
import { playbackPositionUs } from "./playbackPositionStore";

export const createPlaybackSessionSlice: EditorSlice<PlaybackSessionSlice> = (set, get) => ({
  snapSubdivision: 4,
  snapEnabled: true,
  skySnapEnabled: true,
  skySnapDenominator: DEFAULT_SKY_HORIZONTAL_DENOMINATOR,
  showGroundGrid: true,
  showSkyGrid: false,
  timelineView: undefined,
  timelineCollapsed: false,
  loopRange: undefined,
  loopEnabled: false,
  playbackRate: 1,
  trackSpeed: DEFAULT_TRACK_SPEED,
  hitSoundVolume: DEFAULT_HIT_SOUND_VOLUME,
  timingToolsExpanded: false,
  metronomeEnabled: false,
  metronomeVolume: DEFAULT_METRONOME_VOLUME,
  waveformGain: 1,
  controlEventFocus: "all",
  playing: false,
  setSnapSubdivision: (snapSubdivision) => set({ snapSubdivision }),
  setSnapEnabled: (snapEnabled) => set({ snapEnabled }),
  setSkySnapEnabled: (skySnapEnabled) => set({ skySnapEnabled }),
  setSkySnapDenominator: (skySnapDenominator) => set({
    skySnapDenominator: normalizeSkyHorizontalDenominator(skySnapDenominator),
  }),
  setShowGroundGrid: (showGroundGrid) => set({ showGroundGrid }),
  setShowSkyGrid: (showSkyGrid) => set({ showSkyGrid }),
  setTimelineView: (timelineView) => set((state) => {
    if (timelineView === undefined) {
      return state.timelineView === undefined ? state : { timelineView: undefined };
    }
    const startUs = Math.round(timelineView.startUs);
    const endUs = Math.round(timelineView.endUs);
    if (!Number.isSafeInteger(startUs) || !Number.isSafeInteger(endUs) || endUs <= startUs) return state;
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
    const startUs = Math.round(loopRange.startUs);
    const endUs = Math.round(loopRange.endUs);
    const durationUs = endUs - startUs;
    if (!Number.isSafeInteger(startUs) || !Number.isSafeInteger(endUs)
      || !Number.isSafeInteger(durationUs) || durationUs < 10_000) return state;
    return {
      loopRange: {
        startUs,
        endUs,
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
    if (!Number.isSafeInteger(offsetUs)) return false;
    if (chart.baseTiming.offsetUs === offsetUs) return false;
    return state.execute("将第 1 拍对齐当前时间", (draft) => {
      const target = draft.charts[state.activeDifficulty!];
      if (target) target.baseTiming.offsetUs = offsetUs;
    });
  },
  navigateTimelineObject: (direction) => {
    const state = get();
    if (!state.bundle || !state.activeDifficulty) return undefined;
    const chart = state.bundle.charts[state.activeDifficulty];
    if (!chart) return undefined;
    const objects = timelineObjects(chart).filter((object) => {
      if (object.kind === "tempo" || object.kind === "scroll-speed") {
        return state.controlEventFocus === "all" || state.controlEventFocus === object.kind;
      }
      return true;
    });
    const target = adjacentTimelineObject(
      objects,
      playbackPositionUs(),
      state.selectedIds,
      direction,
    );
    if (!target) return undefined;
    set({
      selectedIds: [target.id],
      activeSkyAreaSegmentId: undefined,
      skyAreaSegmentScopeId: undefined,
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
    hitSoundVolume: normalizeHitSoundVolume(hitSoundVolume),
  }),
  setTimingToolsExpanded: (timingToolsExpanded) => set({ timingToolsExpanded }),
  setMetronomeEnabled: (metronomeEnabled) => set({ metronomeEnabled }),
  setMetronomeVolume: (metronomeVolume) => set({
    metronomeVolume: normalizeMetronomeVolume(metronomeVolume),
  }),
  setWaveformGain: (waveformGain) => set((state) => (
    [1, 2, 4, 8, 16].includes(waveformGain) ? { waveformGain } : state
  )),
  setControlEventFocus: (controlEventFocus) => set({ controlEventFocus }),
  setCurrentBpm: (bpm) => {
    const state = get();
    if (!state.bundle || !state.activeDifficulty || !Number.isFinite(bpm) || bpm < 1) return false;
    const chart = state.bundle.charts[state.activeDifficulty];
    if (!chart) return false;
    const bpmMicro = Math.round(bpm * 1_000_000);
    if (!Number.isSafeInteger(bpmMicro) || bpmMicro < 1) return false;
    const source = tempoSourceAt(chart, playbackPositionUs());
    if (source.bpmMicro === bpmMicro) return false;
    return state.execute("修改当前 BPM", (draft) => {
      const target = draft.charts[state.activeDifficulty!];
      if (!target) return;
      if (source.kind === "base") target.baseTiming.bpmMicro = bpmMicro;
      else {
        const event = target.events.find((candidate) => candidate.id === source.event?.id);
        if (event?.type === "tempo") event.bpmMicro = bpmMicro;
      }
    });
  },
  nudgeCurrentBpm: (deltaBpm) => {
    const state = get();
    if (!state.bundle || !state.activeDifficulty || !Number.isFinite(deltaBpm)) return false;
    const chart = state.bundle.charts[state.activeDifficulty];
    if (!chart) return false;
    const source = tempoSourceAt(chart, playbackPositionUs());
    return state.setCurrentBpm(source.bpmMicro / 1_000_000 + deltaBpm);
  },
  nudgeBeatZero: (deltaUs) => {
    const state = get();
    if (!state.bundle || !state.activeDifficulty || !Number.isFinite(deltaUs)) return false;
    const chart = state.bundle.charts[state.activeDifficulty];
    const roundedDeltaUs = Math.round(deltaUs);
    if (!chart || !Number.isSafeInteger(roundedDeltaUs) || roundedDeltaUs === 0) return false;
    const nextOffsetUs = chart.baseTiming.offsetUs + roundedDeltaUs;
    if (!Number.isSafeInteger(nextOffsetUs)) return false;
    return state.execute("微调第 1 拍", (draft) => {
      const target = draft.charts[state.activeDifficulty!];
      if (target) target.baseTiming.offsetUs += roundedDeltaUs;
    });
  },
  nudgeBeatZeroSubdivision: (direction) => {
    const state = get();
    if (!state.bundle || !state.activeDifficulty) return false;
    const chart = state.bundle.charts[state.activeDifficulty];
    if (!chart) return false;
    const timing = new TimingMap(chart);
    const targetUs = timing.adjacentGridTimeUs(chart.baseTiming.offsetUs, state.snapSubdivision, direction);
    return state.nudgeBeatZero(targetUs - chart.baseTiming.offsetUs);
  },
  insertTempoEventAtCurrentTime: (preferredBpm) => {
    const state = get();
    if (!state.bundle || !state.activeDifficulty) return undefined;
    const chart = state.bundle.charts[state.activeDifficulty];
    if (!chart) return undefined;
    const timing = new TimingMap(chart);
    const cursorUs = Math.round(playbackPositionUs());
    const timeUs = state.snapEnabled ? timing.snapTimeUs(cursorUs, state.snapSubdivision) : cursorUs;
    if (!Number.isSafeInteger(timeUs)) return undefined;
    const existing = chart.events.filter((event) => event.type === "tempo" && event.timeUs === timeUs).at(-1);
    if (existing) {
      set({
        selectedIds: [existing.id],
        activeSkyAreaSegmentId: undefined,
        skyAreaSegmentScopeId: undefined,
        controlEventFocus: "tempo",
      });
      return existing.id;
    }
    const source = tempoSourceAt(chart, timeUs);
    const preferredBpmMicro = Number.isFinite(preferredBpm) && preferredBpm! >= 1
      ? Math.round(preferredBpm! * 1_000_000)
      : undefined;
    const bpmMicro = preferredBpmMicro !== undefined
      && Number.isSafeInteger(preferredBpmMicro)
      && preferredBpmMicro >= 1
      ? preferredBpmMicro
      : source.bpmMicro;
    const id = createId();
    const inserted = state.execute("插入 BPM 变化", (draft) => {
      draft.charts[state.activeDifficulty!]?.events.push({
        id,
        type: "tempo",
        timeUs,
        bpmMicro,
        beats: { ...timing.barBeatsAt(timeUs) },
      });
    });
    if (!inserted) return undefined;
    set({ selectedIds: [id], activeSkyAreaSegmentId: undefined, skyAreaSegmentScopeId: undefined, controlEventFocus: "tempo" });
    return id;
  },
  setPlaying: (playing) => set({ playing }),
});
