import { beforeEach, describe, expect, it } from "vitest";
import { createEmptyProject } from "../src/core";
import { useEditorStore } from "../src/store/editorStore";
import { setPlaybackPositionUs } from "../src/store/playbackPositionStore";

function loadTimingProject(): void {
  const bundle = createEmptyProject("minimal", "", "Timing Test");
  bundle.charts.minimal!.baseTiming.bpmMicro = 120_000_000;
  bundle.charts.minimal!.events.push({
    id: "tempo-event",
    type: "tempo",
    timeUs: 1_000_000,
    bpmMicro: 150_000_000,
    beats: { numerator: 4, denominator: 1 },
  });
  useEditorStore.getState().loadProject(bundle);
}

describe("timing workflow store commands", () => {
  beforeEach(() => {
    loadTimingProject();
    setPlaybackPositionUs(0);
  });

  it("updates the tempo source at the cursor through one undoable command", () => {
    const state = useEditorStore.getState();
    expect(state.setCurrentBpm(120)).toBe(false);
    expect(state.past).toHaveLength(0);

    setPlaybackPositionUs(1_500_000);
    expect(useEditorStore.getState().setCurrentBpm(155.25)).toBe(true);
    expect(useEditorStore.getState().bundle?.charts.minimal?.events[0]).toMatchObject({
      id: "tempo-event",
      bpmMicro: 155_250_000,
    });
    expect(useEditorStore.getState().past).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().bundle?.charts.minimal?.events[0]).toMatchObject({
      bpmMicro: 150_000_000,
    });
  });

  it("rejects unsafe fixed-point BPM and Beat 0 values without touching history", () => {
    const state = useEditorStore.getState();
    expect(state.setCurrentBpm(Number.MAX_SAFE_INTEGER)).toBe(false);
    expect(state.nudgeBeatZero(Number.MAX_SAFE_INTEGER + 1)).toBe(false);
    expect(useEditorStore.getState()).toMatchObject({ dirty: false, past: [] });
    expect(useEditorStore.getState().bundle?.charts.minimal?.baseTiming).toMatchObject({
      bpmMicro: 120_000_000,
      offsetUs: 0,
    });

    setPlaybackPositionUs(250_000);
    const id = state.insertTempoEventAtCurrentTime(Number.MAX_SAFE_INTEGER);
    expect(useEditorStore.getState().bundle?.charts.minimal?.events.find((event) => event.id === id)).toMatchObject({
      type: "tempo",
      bpmMicro: 120_000_000,
    });

    const edge = createEmptyProject("minimal", "", "Safe Integer Edge");
    edge.charts.minimal!.baseTiming.offsetUs = Number.MAX_SAFE_INTEGER;
    state.loadProject(edge);
    expect(useEditorStore.getState().nudgeBeatZero(1)).toBe(false);
    expect(useEditorStore.getState()).toMatchObject({ dirty: false, past: [] });
  });

  it("applies every BPM and millisecond nudge step with undo/redo", () => {
    for (const delta of [-0.1, -0.01, 0.01, 0.1]) {
      expect(useEditorStore.getState().nudgeCurrentBpm(delta)).toBe(true);
    }
    expect(useEditorStore.getState().bundle?.charts.minimal?.baseTiming.bpmMicro).toBe(120_000_000);
    expect(useEditorStore.getState().past).toHaveLength(4);
    for (let index = 0; index < 4; index += 1) useEditorStore.getState().undo();
    expect(useEditorStore.getState().bundle?.charts.minimal?.baseTiming.bpmMicro).toBe(120_000_000);
    for (let index = 0; index < 4; index += 1) useEditorStore.getState().redo();

    for (const deltaUs of [-10_000, -1_000, 1_000, 10_000]) {
      expect(useEditorStore.getState().nudgeBeatZero(deltaUs)).toBe(true);
    }
    expect(useEditorStore.getState().bundle?.charts.minimal?.baseTiming.offsetUs).toBe(0);
    expect(useEditorStore.getState()).toMatchObject({ dirty: true, past: expect.any(Array) });
  });

  it("nudges beat zero in exact microseconds and by the active subdivision", () => {
    expect(useEditorStore.getState().nudgeBeatZero(1_000)).toBe(true);
    expect(useEditorStore.getState().bundle?.charts.minimal?.baseTiming.offsetUs).toBe(1_000);
    expect(useEditorStore.getState().nudgeBeatZeroSubdivision(1)).toBe(true);
    expect(useEditorStore.getState().bundle?.charts.minimal?.baseTiming.offsetUs).toBe(126_000);
    useEditorStore.getState().undo();
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().bundle?.charts.minimal?.baseTiming.offsetUs).toBe(0);
  });

  it("moves one subdivision across a BPM boundary in either direction", () => {
    const bundle = createEmptyProject("minimal", "", "Cross Tempo Grid");
    const chart = bundle.charts.minimal!;
    chart.baseTiming.bpmMicro = 120_000_000;
    chart.baseTiming.offsetUs = 900_000;
    chart.events.push({
      id: "slow",
      type: "tempo",
      timeUs: 1_000_000,
      bpmMicro: 60_000_000,
      beats: { numerator: 4, denominator: 1 },
    });
    useEditorStore.getState().loadProject(bundle);

    expect(useEditorStore.getState().nudgeBeatZeroSubdivision(1)).toBe(true);
    expect(useEditorStore.getState().bundle?.charts.minimal?.baseTiming.offsetUs).toBe(1_050_000);
    expect(useEditorStore.getState().nudgeBeatZeroSubdivision(-1)).toBe(true);
    expect(useEditorStore.getState().bundle?.charts.minimal?.baseTiming.offsetUs).toBe(900_000);
  });

  it("inserts snapped tempo changes, selects duplicates, and preserves session isolation", () => {
    setPlaybackPositionUs(260_000);
    const id = useEditorStore.getState().insertTempoEventAtCurrentTime(132.5);
    const inserted = useEditorStore.getState().bundle?.charts.minimal?.events.find((event) => event.id === id);
    expect(inserted).toMatchObject({ type: "tempo", timeUs: 250_000, bpmMicro: 132_500_000 });
    expect(useEditorStore.getState().past).toHaveLength(1);
    expect(useEditorStore.getState().insertTempoEventAtCurrentTime()).toBe(id);
    expect(useEditorStore.getState().past).toHaveLength(1);
    expect(useEditorStore.getState().controlEventFocus).toBe("tempo");

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().bundle?.charts.minimal?.events.some((event) => event.id === id)).toBe(false);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().bundle?.charts.minimal?.events.some((event) => event.id === id)).toBe(true);

    useEditorStore.getState().loadProject(createEmptyProject("minimal", "", "Unsnap"));
    useEditorStore.getState().setSnapEnabled(false);
    setPlaybackPositionUs(333_333);
    const exactId = useEditorStore.getState().insertTempoEventAtCurrentTime();
    expect(useEditorStore.getState().bundle?.charts.minimal?.events.find((event) => event.id === exactId)?.timeUs).toBe(333_333);
  });

  it("keeps metronome and display preferences outside document history", () => {
    const state = useEditorStore.getState();
    state.setMetronomeEnabled(true);
    state.setMetronomeVolume(0.23);
    state.setWaveformGain(8);
    state.setControlEventFocus("scroll-speed");
    state.setTimingToolsExpanded(true);
    state.setTimelineCollapsed(true);
    expect(useEditorStore.getState()).toMatchObject({
      dirty: false,
      past: [],
      metronomeEnabled: true,
      metronomeVolume: 0.23,
      waveformGain: 8,
      controlEventFocus: "scroll-speed",
      timingToolsExpanded: true,
      timelineCollapsed: true,
    });

    expect(state.addDifficulty("ultimate", "")).toBe(true);
    expect(useEditorStore.getState()).toMatchObject({
      activeDifficulty: "ultimate",
      metronomeEnabled: true,
      metronomeVolume: 0.23,
      waveformGain: 8,
      controlEventFocus: "scroll-speed",
      timingToolsExpanded: true,
      timelineCollapsed: true,
    });

    state.loadProject(createEmptyProject("minimal", "", "Fresh Session"));
    expect(useEditorStore.getState()).toMatchObject({
      metronomeEnabled: false,
      metronomeVolume: 0.23,
      waveformGain: 1,
      controlEventFocus: "all",
      timingToolsExpanded: false,
      timelineCollapsed: true,
    });
  });
});
