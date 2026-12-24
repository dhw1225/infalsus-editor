import { beforeEach, describe, expect, it } from "vitest";
import {
  createEmptyProject,
  exportNativeChart,
  rational,
  rationalFromFloat,
  rationalToNumber,
  validateChart,
  type SkyAreaNote,
} from "../src/core";
import { useEditorStore } from "../src/store/editorStore";
import {
  setPlaybackPositionUs,
  usePlaybackPositionStore,
} from "../src/store/playbackPositionStore";

function storeSkyPoint(center: [number, number], width: [number, number]) {
  return { center: rational(center[0], center[1]), width: rational(width[0], width[1]) };
}

function storeSkySegment(
  id: string,
  startUs: number,
  endUs: number,
  start: ReturnType<typeof storeSkyPoint>,
  end = start,
) {
  return { id, startUs, endUs, start, end, leftEasing: "linear" as const, rightEasing: "linear" as const };
}

function storeSkyArea(
  id: string,
  segments: ReturnType<typeof storeSkySegment>[],
  nativeGroupId?: number,
): SkyAreaNote {
  return { id, type: "field", segments, nativeGroupId };
}

describe("command history", () => {
  beforeEach(() => {
    useEditorStore.getState().createProject("minimal", "", "Store Test");
    useEditorStore.getState().setSkySnapEnabled(true);
    useEditorStore.getState().setSkySnapDenominator(64);
    useEditorStore.getState().setTool("tap");
  });

  it("undoes and redoes note placement through Immer patches", () => {
    const store = useEditorStore.getState();
    store.addAt(500_000, 2);
    expect(useEditorStore.getState().bundle?.charts.minimal?.notes).toHaveLength(1);

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().bundle?.charts.minimal?.notes).toHaveLength(0);

    useEditorStore.getState().redo();
    expect(useEditorStore.getState().bundle?.charts.minimal?.notes).toHaveLength(1);
  });

  it("adds an empty difficulty with copied base timing and independent level", () => {
    const state = useEditorStore.getState();
    state.execute("修改时序", (draft) => {
      const chart = draft.charts.minimal!;
      chart.baseTiming.bpmMicro = 200_000_000;
      chart.baseTiming.offsetUs = 125_000;
      chart.notes.push({ id: "source-note", type: "tap", timeUs: 0, laneStart: 2, laneSpan: 1 });
      chart.events.push({ id: "source-scroll", type: "scroll-speed", timeUs: 0, multiplierMicro: 2_000_000 });
    });

    expect(useEditorStore.getState().addDifficulty("ultimate", "10+")).toBe(true);
    const next = useEditorStore.getState();
    expect(next.activeDifficulty).toBe("ultimate");
    expect(next.bundle?.charts.ultimate?.level).toBe("10+");
    expect(next.bundle?.charts.ultimate?.baseTiming.bpmMicro).toBe(200_000_000);
    expect(next.bundle?.charts.ultimate?.baseTiming.offsetUs).toBe(125_000);
    expect(next.bundle?.charts.ultimate?.notes).toEqual([]);
    expect(next.bundle?.charts.ultimate?.events).toEqual([]);
  });

  it("removes difficulties safely and restores active difficulty through history", () => {
    const state = useEditorStore.getState();
    expect(state.addDifficulty("forbidden", "12")).toBe(true);
    expect(useEditorStore.getState().removeDifficulty("forbidden")).toBe(true);
    expect(useEditorStore.getState().activeDifficulty).toBe("minimal");
    expect(useEditorStore.getState().bundle?.charts.forbidden).toBeUndefined();

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().bundle?.charts.forbidden).toBeDefined();
    expect(useEditorStore.getState().activeDifficulty).toBe("forbidden");

    useEditorStore.getState().redo();
    expect(useEditorStore.getState().bundle?.charts.forbidden).toBeUndefined();
    expect(useEditorStore.getState().activeDifficulty).toBe("minimal");
    expect(useEditorStore.getState().removeDifficulty("minimal")).toBe(false);
  });

  it("marks command changes dirty while retaining a stable selection", () => {
    const id = useEditorStore.getState().addAt(250_000, 3);
    expect(useEditorStore.getState().dirty).toBe(true);
    expect(useEditorStore.getState().selectedIds).toEqual([id]);
  });

  it("keeps Flick direction edits authoritative through Inspector history and native export", () => {
    const state = useEditorStore.getState();
    state.execute("准备原生 Flick 方向", (draft) => {
      draft.charts.minimal!.notes.push(
        {
          id: "imported-flick-a",
          type: "flick",
          timeUs: 124_616_000,
          center: rational(51, 64),
          width: rational(18, 64),
          direction: "right",
          nativeCode: 4,
        },
        {
          id: "imported-flick-b",
          type: "flick",
          timeUs: 124_835_000,
          center: rational(51, 64),
          width: rational(18, 64),
          direction: "left",
          nativeCode: 16,
        },
        { id: "untouched-ground", type: "tap", timeUs: 200_000, laneStart: 2, laneSpan: 1 },
      );
    });

    const before = useEditorStore.getState().bundle!.charts.minimal!.notes
      .find((note) => note.id === "imported-flick-a");
    if (!before || before.type !== "flick") throw new Error("Expected imported Flick");
    const beforeCenter = structuredClone(before.center);
    const beforeWidth = structuredClone(before.width);
    const beforeTime = before.timeUs;
    const beforeOther = structuredClone(useEditorStore.getState().bundle!.charts.minimal!.notes
      .find((note) => note.id === "untouched-ground"));

    state.setSelection(["imported-flick-a"]);
    state.updateNote("imported-flick-a", (target) => {
      if (target.type === "flick") target.direction = "left";
    });
    let chart = useEditorStore.getState().bundle!.charts.minimal!;
    let edited = chart.notes.find((note) => note.id === "imported-flick-a");
    expect(edited).toMatchObject({
      type: "flick",
      timeUs: beforeTime,
      center: beforeCenter,
      width: beforeWidth,
      direction: "left",
      nativeCode: 4,
    });
    expect(chart.notes.find((note) => note.id === "untouched-ground")).toEqual(beforeOther);
    expect(exportNativeChart(chart).text).toContain("flick(124616,51,64,18,16)");

    useEditorStore.getState().undo();
    edited = useEditorStore.getState().bundle!.charts.minimal!.notes
      .find((note) => note.id === "imported-flick-a");
    expect(edited).toMatchObject({ direction: "right", nativeCode: 4 });
    useEditorStore.getState().redo();
    edited = useEditorStore.getState().bundle!.charts.minimal!.notes
      .find((note) => note.id === "imported-flick-a");
    expect(edited).toMatchObject({ direction: "left", nativeCode: 4 });

    useEditorStore.getState().setSelection(["imported-flick-a", "imported-flick-b"]);
    const historyBeforeBatch = useEditorStore.getState().past.length;
    expect(useEditorStore.getState().applySelectionInspectorUpdate({
      kind: "flick-properties",
      direction: "right",
    })).toBe(true);
    chart = useEditorStore.getState().bundle!.charts.minimal!;
    expect(useEditorStore.getState().past).toHaveLength(historyBeforeBatch + 1);
    expect(chart.notes.filter((note) => note.type === "flick").map((note) => note.direction))
      .toEqual(["right", "right"]);
    expect(exportNativeChart(chart).text).toContain("flick(124835,51,64,18,4)");
  });

  it("does not clear newer edits when an older asynchronous save snapshot finishes", () => {
    const state = useEditorStore.getState();
    state.markSaved("D:\\charts\\timing");
    const savedSnapshot = useEditorStore.getState().bundle!;
    state.execute("保存期间修改", (draft) => {
      draft.manifest.metadata.title = "Newer title";
    });

    useEditorStore.getState().markSaved("D:\\charts\\timing", savedSnapshot);
    expect(useEditorStore.getState()).toMatchObject({
      dirty: true,
      projectPath: "D:\\charts\\timing",
      statusMessage: "已保存快照；仍有后续修改未保存",
    });

    const otherProject = createEmptyProject("minimal", "", "Other project");
    useEditorStore.getState().loadProject(otherProject, "D:\\charts\\other");
    useEditorStore.getState().markSaved("D:\\charts\\timing", savedSnapshot);
    expect(useEditorStore.getState()).toMatchObject({
      projectPath: "D:\\charts\\other",
      statusMessage: "工程已打开",
    });
  });

  it("keeps timeline view and loop state transient while aligning beat zero through history", () => {
    const state = useEditorStore.getState();
    state.markSaved();
    state.setTimelineView({ startUs: 100_000, endUs: 2_000_000 });
    state.setTimelineCollapsed(true);
    state.setLoopRange({ startUs: 250_000, endUs: 750_000 });
    state.setLoopEnabled(true);
    expect(useEditorStore.getState().dirty).toBe(false);
    expect(useEditorStore.getState().past).toHaveLength(0);

    setPlaybackPositionUs(375_000);
    expect(state.alignBeatZeroToCurrentTime()).toBe(true);
    expect(useEditorStore.getState().bundle?.charts.minimal?.baseTiming.offsetUs).toBe(375_000);
    expect(useEditorStore.getState().past).toHaveLength(1);
    expect(state.alignBeatZeroToCurrentTime()).toBe(false);
    expect(useEditorStore.getState().past).toHaveLength(1);
    state.undo();
    expect(useEditorStore.getState().bundle?.charts.minimal?.baseTiming.offsetUs).toBe(0);
    state.redo();
    expect(useEditorStore.getState().bundle?.charts.minimal?.baseTiming.offsetUs).toBe(375_000);
  });

  it("keeps independent surface-grid visibility as session-only state", () => {
    const state = useEditorStore.getState();
    state.markSaved();
    const bundleBefore = state.bundle;

    expect(state.showGroundGrid).toBe(true);
    expect(state.showSkyGrid).toBe(false);
    state.setShowGroundGrid(false);
    state.setShowSkyGrid(true);

    const toggled = useEditorStore.getState();
    expect(toggled.showGroundGrid).toBe(false);
    expect(toggled.showSkyGrid).toBe(true);
    expect(toggled.bundle).toBe(bundleBefore);
    expect(toggled.dirty).toBe(false);
    expect(toggled.past).toHaveLength(0);

    toggled.createProject("forbidden", "12", "Grid Session Test");
    expect(useEditorStore.getState().showGroundGrid).toBe(false);
    expect(useEditorStore.getState().showSkyGrid).toBe(true);

    useEditorStore.getState().setShowGroundGrid(true);
    useEditorStore.getState().setShowSkyGrid(false);
  });

  it("shares one history gateway across document and editing slices while session actions stay transient", () => {
    const initial = useEditorStore.getState();
    initial.markSaved();
    const bundleBeforeSession = useEditorStore.getState().bundle;
    setPlaybackPositionUs(750_000);
    initial.setPlaybackRate(1.25);
    initial.setLoopRange({ startUs: 100_000, endUs: 400_000 });
    expect(useEditorStore.getState().bundle).toBe(bundleBeforeSession);
    expect(useEditorStore.getState().past).toHaveLength(0);
    expect(useEditorStore.getState().dirty).toBe(false);

    expect(useEditorStore.getState().addDifficulty("ultimate", "10")).toBe(true);
    expect(useEditorStore.getState().past).toHaveLength(1);
    expect(useEditorStore.getState().dirty).toBe(true);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().bundle?.charts.ultimate).toBeUndefined();

    useEditorStore.getState().createProject("minimal", "", "Shared Gateway Test");
    const historyBeforeEdit = useEditorStore.getState().past.length;
    useEditorStore.getState().setTool("tap");
    const noteId = useEditorStore.getState().addAt(250_000, 2);
    expect(noteId).toBeDefined();
    expect(useEditorStore.getState().past).toHaveLength(historyBeforeEdit + 1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().bundle?.charts.minimal?.notes).toEqual([]);
  });

  it("isolates high-frequency playback positions from editor-store subscribers", () => {
    let editorUpdates = 0;
    let positionUpdates = 0;
    const unsubscribeEditor = useEditorStore.subscribe(() => { editorUpdates += 1; });
    const unsubscribePosition = usePlaybackPositionStore.subscribe(() => { positionUpdates += 1; });

    for (let frame = 1; frame <= 120; frame += 1) {
      setPlaybackPositionUs(frame * 16_667);
    }

    unsubscribeEditor();
    unsubscribePosition();
    expect(editorUpdates).toBe(0);
    expect(positionUpdates).toBe(120);
    expect(usePlaybackPositionStore.getState().currentTimeUs).toBe(2_000_040);
  });

  it("navigates simultaneous timeline objects individually and wraps", () => {
    const state = useEditorStore.getState();
    state.execute("创建时间轴对象", (draft) => {
      const chart = draft.charts.minimal!;
      chart.events.push({ id: "tempo-nav", type: "tempo", timeUs: 500_000, bpmMicro: 120_000_000, beats: { numerator: 4, denominator: 1 } });
      chart.notes.push({ id: "tap-nav", type: "tap", timeUs: 500_000, laneStart: 2, laneSpan: 1 });
    });
    state.setSelection([]);
    setPlaybackPositionUs(500_000);
    expect(state.navigateTimelineObject(1)?.id).toBe("tempo-nav");
    expect(useEditorStore.getState().selectedIds).toEqual(["tempo-nav"]);
    expect(state.navigateTimelineObject(1)?.id).toBe("tap-nav");
    expect(state.navigateTimelineObject(1)?.id).toBe("tempo-nav");
  });

  it("skips history and dirty state for commands without document changes", () => {
    useEditorStore.getState().markSaved();
    const before = useEditorStore.getState();
    const historyLength = before.past.length;
    const updatedAt = before.bundle?.manifest.metadata.updatedAt;

    useEditorStore.getState().execute("无变化", (draft) => {
      const chart = draft.charts.minimal!;
      chart.level = chart.level;
    });

    const after = useEditorStore.getState();
    expect(after.past).toHaveLength(historyLength);
    expect(after.future).toEqual([]);
    expect(after.dirty).toBe(false);
    expect(after.bundle?.manifest.metadata.updatedAt).toBe(updatedAt);
  });

  it("keeps selection IDs across time scrolling and applies full-chart time ranges", () => {
    const tapId = useEditorStore.getState().addAt(100_000, 1)!;
    useEditorStore.getState().setTool("tap");
    const secondTapId = useEditorStore.getState().addAt(250_000, 3)!;
    useEditorStore.getState().setTool("hold");
    const holdId = useEditorStore.getState().addAt(400_000, 2)!;
    useEditorStore.getState().setTool("sky-area");
    const skyAreaId = useEditorStore.getState().addAt(600_000, 0.5)!;
    useEditorStore.getState().setTool("tempo");
    const tempoId = useEditorStore.getState().addAt(250_000, 0)!;
    useEditorStore.getState().setTool("scroll");
    const scrollId = useEditorStore.getState().addAt(600_000, 0)!;
    useEditorStore.getState().setTool("lane");
    const laneId = useEditorStore.getState().addAt(700_000, 2)!;

    useEditorStore.getState().setSelection([tapId, secondTapId]);
    setPlaybackPositionUs(2_000_000);
    expect(useEditorStore.getState().selectedIds).toEqual([tapId, secondTapId]);

    const skyArea = useEditorStore.getState().bundle?.charts.minimal?.notes.find((note) => note.id === skyAreaId);
    if (skyArea?.type !== "field") throw new Error("Expected SkyArea");
    useEditorStore.getState().setActiveSkyAreaSegment(skyArea.segments[0].id);
    const historyLength = useEditorStore.getState().past.length;
    useEditorStore.getState().setTool("time-range");
    useEditorStore.getState().setTimeRangeStart(600_000);
    expect(useEditorStore.getState().timeRangePhase).toBe("end");
    expect(useEditorStore.getState().applyTimeRangeSelection(600_000, 250_000)).toBe(true);

    const state = useEditorStore.getState();
    expect(state.tool).toBe("select");
    expect(state.timeRangeStartUs).toBe(250_000);
    expect(state.timeRangeEndUs).toBe(600_000);
    expect(state.selectedIds).toEqual([secondTapId, holdId, skyAreaId, tempoId, scrollId]);
    expect(state.selectedIds).not.toContain(tapId);
    expect(state.selectedIds).not.toContain(laneId);
    expect(state.activeSkyAreaSegmentId).toBeUndefined();
    expect(state.past).toHaveLength(historyLength);

    expect(useEditorStore.getState().beginNoteEdit("移动范围选区")).toBe(true);
    useEditorStore.getState().previewSelectionMove(100_000, 0);
    useEditorStore.getState().commitNoteEdit();
    const movedChart = useEditorStore.getState().bundle?.charts.minimal;
    expect(movedChart?.notes.find((note) => note.id === secondTapId)).toMatchObject({ timeUs: 350_000 });
    expect(movedChart?.notes.find((note) => note.id === holdId)).toMatchObject({ timeUs: 500_000 });
    const movedField = movedChart?.notes.find((note) => note.id === skyAreaId);
    expect(movedField?.type).toBe("field");
    if (movedField?.type === "field") expect(movedField.segments[0].startUs).toBe(700_000);
    expect(useEditorStore.getState().past).toHaveLength(historyLength + 1);
  });

  it("moves selected notes, every SkyArea segment, and control events in one history entry", () => {
    useEditorStore.getState().execute("准备 Inspector 批量移动", (draft) => {
      draft.charts.minimal!.notes.push(
        { id: "inspector-tap", type: "tap", timeUs: 100_000, laneStart: 1, laneSpan: 1 },
        { id: "inspector-hold", type: "hold", timeUs: 200_000, durationUs: 600_000, laneStart: 2, laneSpan: 1 },
        {
          id: "inspector-skyArea",
          type: "field",
          segments: [
            {
              id: "inspector-skyArea-a",
              startUs: 300_000,
              endUs: 500_000,
              start: { center: rationalFromFloat(0.25), width: rationalFromFloat(0.2) },
              end: { center: rationalFromFloat(0.5), width: rationalFromFloat(0.2) },
              leftEasing: "linear",
              rightEasing: "linear",
            },
            {
              id: "inspector-skyArea-b",
              startUs: 500_000,
              endUs: 800_000,
              start: { center: rationalFromFloat(0.5), width: rationalFromFloat(0.2) },
              end: { center: rationalFromFloat(0.75), width: rationalFromFloat(0.2) },
              leftEasing: "ease-in",
              rightEasing: "ease-out",
            },
          ],
        },
      );
      draft.charts.minimal!.events.push(
        { id: "inspector-tempo", type: "tempo", timeUs: 400_000, bpmMicro: 120_000_000, beats: { numerator: 4, denominator: 1 } },
        { id: "inspector-scroll", type: "scroll-speed", timeUs: 600_000, multiplierMicro: 1_000_000 },
        { id: "inspector-lane", type: "lane-visibility", timeUs: 700_000, lane: 2, enabled: false },
      );
    });
    const selectedIds = [
      "inspector-tap",
      "inspector-hold",
      "inspector-skyArea",
      "inspector-tempo",
      "inspector-scroll",
      "inspector-lane",
    ];
    useEditorStore.getState().setSelection(selectedIds);
    const historyLength = useEditorStore.getState().past.length;

    expect(useEditorStore.getState().applySelectionInspectorUpdate({
      kind: "time-offset",
      deltaUs: 125_001,
    })).toBe(true);

    let state = useEditorStore.getState();
    expect(state.past).toHaveLength(historyLength + 1);
    expect(state.selectedIds).toEqual(selectedIds);
    const chart = state.bundle?.charts.minimal;
    expect(chart?.notes.find((note) => note.id === "inspector-tap")).toMatchObject({ timeUs: 225_001 });
    expect(chart?.notes.find((note) => note.id === "inspector-hold")).toMatchObject({ timeUs: 325_001 });
    const skyArea = chart?.notes.find((note) => note.id === "inspector-skyArea");
    expect(skyArea?.type).toBe("field");
    if (skyArea?.type === "field") {
      expect(skyArea.segments.map(({ startUs, endUs }) => [startUs, endUs])).toEqual([
        [425_001, 625_001],
        [625_001, 925_001],
      ]);
    }
    expect(chart?.events.map((event) => event.timeUs)).toEqual([525_001, 725_001, 825_001]);

    useEditorStore.getState().undo();
    state = useEditorStore.getState();
    expect(state.bundle?.charts.minimal?.notes.find((note) => note.id === "inspector-skyArea"))
      .toMatchObject({ type: "field" });
    const restoredField = state.bundle?.charts.minimal?.notes.find((note) => note.id === "inspector-skyArea");
    if (restoredField?.type === "field") expect(restoredField.segments[0].startUs).toBe(300_000);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().bundle?.charts.minimal?.events.find((event) => event.id === "inspector-tempo")?.timeUs)
      .toBe(525_001);
  });

  it("reuses horizontal limits and rejects incompatible selections", () => {
    useEditorStore.getState().execute("准备 Inspector 横向编辑", (draft) => {
      draft.charts.minimal!.notes.push(
        { id: "horizontal-tap", type: "tap", timeUs: 100_000, laneStart: 1, laneSpan: 1 },
        {
          id: "horizontal-flick",
          type: "flick",
          timeUs: 200_000,
          center: rationalFromFloat(0.25),
          width: rationalFromFloat(0.5),
          direction: "left",
        },
      );
      draft.charts.minimal!.events.push(
        { id: "horizontal-lane", type: "lane-visibility", timeUs: 150_000, lane: 4, enabled: false },
        { id: "horizontal-tempo", type: "tempo", timeUs: 250_000, bpmMicro: 120_000_000, beats: { numerator: 4, denominator: 1 } },
      );
    });

    useEditorStore.getState().setSelection(["horizontal-tap", "horizontal-lane"]);
    expect(useEditorStore.getState().applySelectionInspectorUpdate({ kind: "horizontal-offset", delta: 3 })).toBe(true);
    let chart = useEditorStore.getState().bundle?.charts.minimal;
    expect(chart?.notes.find((note) => note.id === "horizontal-tap")).toMatchObject({ laneStart: 2 });
    expect(chart?.events.find((event) => event.id === "horizontal-lane")).toMatchObject({ lane: 5 });

    useEditorStore.getState().setSelection(["horizontal-flick"]);
    expect(useEditorStore.getState().applySelectionInspectorUpdate({ kind: "horizontal-offset", delta: 3 })).toBe(true);
    chart = useEditorStore.getState().bundle?.charts.minimal;
    const flick = chart?.notes.find((note) => note.id === "horizontal-flick");
    if (flick?.type === "flick") expect(flick.center).toEqual(rationalFromFloat(0.75));

    useEditorStore.getState().setSelection(["horizontal-tap", "horizontal-tempo"]);
    const historyLength = useEditorStore.getState().past.length;
    expect(useEditorStore.getState().applySelectionInspectorUpdate({ kind: "horizontal-offset", delta: 1 })).toBe(false);
    expect(useEditorStore.getState().past).toHaveLength(historyLength);
    expect(useEditorStore.getState().bundle?.charts.minimal?.notes.find((note) => note.id === "horizontal-tap"))
      .toMatchObject({ laneStart: 2 });
  });

  it("applies same-type properties atomically and preserves selection IDs", () => {
    useEditorStore.getState().execute("准备 Inspector 公共属性", (draft) => {
      draft.charts.minimal!.notes.push(
        { id: "shape-a", type: "tap", timeUs: 100_000, laneStart: 1, laneSpan: 1 },
        { id: "shape-b", type: "hold", timeUs: 500_000, durationUs: 400_000, laneStart: 2, laneSpan: 1 },
        { id: "hold-a", type: "hold", timeUs: 1_000_000, durationUs: 400_000, laneStart: 1, laneSpan: 1 },
        { id: "hold-b", type: "hold", timeUs: 1_500_000, durationUs: 600_000, laneStart: 2, laneSpan: 1 },
        { id: "flick-a", type: "flick", timeUs: 2_000_000, center: rationalFromFloat(0.25), width: rationalFromFloat(0.2), direction: "left" },
        { id: "flick-b", type: "flick", timeUs: 2_500_000, center: rationalFromFloat(0.75), width: rationalFromFloat(0.3), direction: "left" },
        { id: "shape-blocker", type: "tap", timeUs: 100_000, laneStart: 2, laneSpan: 1 },
      );
    });

    useEditorStore.getState().setSelection(["shape-a", "shape-b"]);
    const shapeSelection = useEditorStore.getState().selectedIds;
    const shapeHistory = useEditorStore.getState().past.length;
    expect(useEditorStore.getState().applySelectionInspectorUpdate({ kind: "ground-shape", laneStart: 3, laneSpan: 1 })).toBe(true);
    let chart = useEditorStore.getState().bundle?.charts.minimal;
    expect(chart?.notes.find((note) => note.id === "shape-a")).toMatchObject({ laneStart: 3, laneSpan: 1 });
    expect(chart?.notes.find((note) => note.id === "shape-b")).toMatchObject({ laneStart: 3, laneSpan: 1 });
    expect(useEditorStore.getState().selectedIds).toEqual(shapeSelection);
    expect(useEditorStore.getState().past).toHaveLength(shapeHistory + 1);

    useEditorStore.getState().setSelection(["hold-a", "hold-b"]);
    expect(useEditorStore.getState().applySelectionInspectorUpdate({ kind: "hold-duration", durationUs: 750_001 })).toBe(true);
    chart = useEditorStore.getState().bundle?.charts.minimal;
    expect(chart?.notes.find((note) => note.id === "hold-a")).toMatchObject({ durationUs: 750_001 });
    expect(chart?.notes.find((note) => note.id === "hold-b")).toMatchObject({ durationUs: 750_001 });

    useEditorStore.getState().setSelection(["flick-a", "flick-b"]);
    expect(useEditorStore.getState().applySelectionInspectorUpdate({
      kind: "flick-properties",
      width: rationalFromFloat(0.4),
      direction: "right",
    })).toBe(true);
    chart = useEditorStore.getState().bundle?.charts.minimal;
    for (const id of ["flick-a", "flick-b"]) {
      const note = chart?.notes.find((candidate) => candidate.id === id);
      expect(note).toMatchObject({ type: "flick", direction: "right" });
      if (note?.type === "flick") expect(note.width).toEqual(rationalFromFloat(0.4));
    }

    useEditorStore.getState().setSelection(["shape-a", "shape-b"]);
    const beforeRejected = structuredClone(useEditorStore.getState().bundle?.charts.minimal?.notes);
    const rejectedHistory = useEditorStore.getState().past.length;
    expect(useEditorStore.getState().applySelectionInspectorUpdate({ kind: "ground-shape", laneStart: 2 })).toBe(false);
    expect(useEditorStore.getState().past).toHaveLength(rejectedHistory);
    expect(useEditorStore.getState().bundle?.charts.minimal?.notes).toEqual(beforeRejected);
    expect(useEditorStore.getState().applySelectionInspectorUpdate({ kind: "hold-duration", durationUs: 0 })).toBe(false);
    expect(useEditorStore.getState().applySelectionInspectorUpdate({ kind: "flick-properties", width: rationalFromFloat(2) })).toBe(false);
  });

  it("keeps horizontal SKY snap settings as session-only preferences", () => {
    const state = useEditorStore.getState();
    state.markSaved();
    const bundleBefore = state.bundle;
    const historyLength = state.past.length;

    expect(state.skySnapEnabled).toBe(true);
    expect(state.skySnapDenominator).toBe(64);
    state.setSkySnapEnabled(false);
    state.setSkySnapDenominator(32);
    expect(useEditorStore.getState().skySnapEnabled).toBe(false);
    expect(useEditorStore.getState().skySnapDenominator).toBe(32);
    state.setSkySnapDenominator(79);

    const updated = useEditorStore.getState();
    expect(updated.skySnapDenominator).toBe(64);
    expect(updated.bundle).toBe(bundleBefore);
    expect(updated.past).toHaveLength(historyLength);
    expect(updated.dirty).toBe(false);
  });

  it("uses the selected denominator for Flick and SkyArea placement", () => {
    const state = useEditorStore.getState();
    state.setSkySnapDenominator(32);
    state.markSaved();
    const historyLength = state.past.length;

    state.setTool("flick-left");
    const flickId = state.addAt(100_000, 0.37)!;
    state.setTool("sky-area");
    const skyAreaId = state.addAt(300_000, 0.41)!;

    const chart = useEditorStore.getState().bundle!.charts.minimal!;
    const flick = chart.notes.find((note) => note.id === flickId);
    const skyArea = chart.notes.find((note) => note.id === skyAreaId);
    expect(flick?.type).toBe("flick");
    if (flick?.type === "flick") {
      expect(flick.center.denominator).toBe(32);
      expect(flick.width.denominator).toBe(32);
    }
    expect(skyArea?.type).toBe("field");
    if (skyArea?.type === "field") {
      for (const segment of skyArea.segments) {
        expect(segment.start.center.denominator).toBe(32);
        expect(segment.start.width.denominator).toBe(32);
        expect(segment.end.center.denominator).toBe(32);
        expect(segment.end.width.denominator).toBe(32);
      }
    }
    expect(useEditorStore.getState().past).toHaveLength(historyLength + 2);
    expect(useEditorStore.getState().dirty).toBe(true);
  });

  it("uses the gesture snapshot for symmetric fixed-grid resize and whole-SKY movement", () => {
    const state = useEditorStore.getState();
    state.execute("准备水平对齐手势", (draft) => {
      draft.charts.minimal!.notes.push(
        {
          id: "grid-flick",
          type: "flick",
          timeUs: 100_000,
          center: rational(39, 79),
          width: rational(19, 79),
          direction: "left",
        },
        storeSkyArea("grid-field", [
          storeSkySegment(
            "grid-segment-a",
            200_000,
            300_000,
            storeSkyPoint([39, 79], [19, 79]),
            storeSkyPoint([1, 2], [1, 4]),
          ),
          storeSkySegment(
            "grid-segment-b",
            300_000,
            450_000,
            storeSkyPoint([1, 2], [1, 4]),
            storeSkyPoint([3, 5], [1, 5]),
          ),
        ]),
      );
    });
    const historyBeforeResize = useEditorStore.getState().past.length;
    state.setSelection(["grid-flick"]);
    expect(state.beginNoteEdit("调整固定水平网格")).toBe(true);
    for (const requestedEdge of [0.2, 0.200_1, 0.201]) {
      state.previewSkyResize("grid-flick", "left", requestedEdge);
      const current = useEditorStore.getState().bundle!.charts.minimal!.notes
        .find((note) => note.id === "grid-flick");
      expect(current?.type).toBe("flick");
      if (current?.type === "flick") {
        expect(current.center.denominator).toBe(64);
        expect(current.width.denominator).toBe(64);
        expect(validateChart(useEditorStore.getState().bundle!.charts.minimal!)
          .filter((issue) => issue.objectId === "grid-flick")).toEqual([]);
      }
    }
    state.commitNoteEdit();
    expect(useEditorStore.getState().past).toHaveLength(historyBeforeResize + 1);
    const resized = useEditorStore.getState().bundle!.charts.minimal!.notes
      .find((note) => note.id === "grid-flick");
    state.undo();
    const restored = useEditorStore.getState().bundle!.charts.minimal!.notes
      .find((note) => note.id === "grid-flick");
    expect(restored).toMatchObject({ center: rational(39, 79), width: rational(19, 79) });
    state.redo();
    expect(useEditorStore.getState().bundle!.charts.minimal!.notes
      .find((note) => note.id === "grid-flick")).toEqual(resized);

    state.setSelection(["grid-field"]);
    const fieldBeforeResize = useEditorStore.getState().bundle!.charts.minimal!.notes
      .find((note) => note.id === "grid-field");
    if (!fieldBeforeResize || fieldBeforeResize.type !== "field") throw new Error("Expected grid SkyArea");
    const fieldResizeEnd = structuredClone(fieldBeforeResize.segments[0].end);
    const historyBeforeFieldResize = useEditorStore.getState().past.length;
    expect(state.beginNoteEdit("调整固定水平网格 SkyArea 对称宽度")).toBe(true);
    for (const requestedEdge of [0.624, 0.625, 0.626]) {
      state.previewSkyResize("grid-field", "right", requestedEdge, { segmentId: "grid-segment-a", endpoint: "start" });
    }
    const resizedField = useEditorStore.getState().bundle!.charts.minimal!.notes
      .find((note) => note.id === "grid-field");
    expect(resizedField?.type).toBe("field");
    if (resizedField?.type === "field") {
      expect(resizedField.segments[0].start.center).toEqual({ numerator: 32, denominator: 64 });
      expect(resizedField.segments[0].start.width).toEqual({ numerator: 16, denominator: 64 });
      expect(resizedField.segments[0].end).toEqual(fieldResizeEnd);
      expect(validateChart(useEditorStore.getState().bundle!.charts.minimal!)
        .filter((issue) => issue.objectId === "grid-field")).toEqual([]);
    }
    state.commitNoteEdit();
    expect(useEditorStore.getState().past).toHaveLength(historyBeforeFieldResize + 1);

    const historyBeforeMove = useEditorStore.getState().past.length;
    expect(state.beginNoteEdit("移动固定水平网格")).toBe(true);
    state.previewSelectionMove(0, 0.17);
    const moved = useEditorStore.getState().bundle!.charts.minimal!.notes
      .find((note) => note.id === "grid-field");
    expect(moved?.type).toBe("field");
    if (moved?.type === "field") {
      for (const segment of moved.segments) {
        expect(segment.start.center.denominator).toBe(64);
        expect(segment.start.width.denominator).toBe(64);
        expect(segment.end.center.denominator).toBe(64);
        expect(segment.end.width.denominator).toBe(64);
      }
      expect(validateChart(useEditorStore.getState().bundle!.charts.minimal!)
        .filter((issue) => issue.objectId === "grid-field")).toEqual([]);
    }
    state.commitNoteEdit();
    expect(useEditorStore.getState().past).toHaveLength(historyBeforeMove + 1);
  });

  it("resizes and moves each side of a SkyArea join independently", () => {
    const state = useEditorStore.getState();
    state.execute("准备 SkyArea 连接点", (draft) => {
      draft.charts.minimal!.notes.push(storeSkyArea("join-chain", [
        storeSkySegment("join-first", 0, 400_000, storeSkyPoint([1, 4], [1, 8]), storeSkyPoint([1, 2], [1, 4])),
        storeSkySegment("join-second", 400_000, 800_000, storeSkyPoint([1, 2], [1, 4]), storeSkyPoint([3, 4], [1, 8])),
      ]));
    });
    const segmentsOf = () => {
      const note = useEditorStore.getState().bundle!.charts.minimal!.notes.find((item) => item.id === "join-chain");
      if (note?.type !== "field") throw new Error("Expected SkyArea");
      return note.segments;
    };
    const before = structuredClone(segmentsOf());
    state.setSelection(["join-chain"], "join-first");
    const history = useEditorStore.getState().past.length;

    // Width: only the previous segment's end changes; the next start keeps its geometry.
    expect(state.beginNoteEdit("调整连接点宽度")).toBe(true);
    state.previewSkyResize("join-chain", "right", 0.75, { segmentId: "join-first", endpoint: "end" });
    let segments = segmentsOf();
    expect(segments[0].end).toEqual({ center: { numerator: 32, denominator: 64 }, width: { numerator: 32, denominator: 64 } });
    expect(segments[1].start).toEqual(before[1].start);
    state.commitNoteEdit();

    // Centre on the aligned grid: whole steps only, less than half a step keeps the source.
    expect(state.beginNoteEdit("移动连接点中心")).toBe(true);
    const target = { segmentId: "join-second", endpoint: "start" as const };
    state.previewSkyAreaCenter("join-chain", target, 0.4 / 64);
    expect(segmentsOf()[1].start).toEqual(before[1].start);
    state.previewSkyAreaCenter("join-chain", target, 5.3 / 64);
    segments = segmentsOf();
    expect(segments[1].start).toEqual({ center: { numerator: 37, denominator: 64 }, width: before[1].start.width });
    expect(segments[0].end).toEqual({ center: { numerator: 32, denominator: 64 }, width: { numerator: 32, denominator: 64 } });
    expect(segments[1].end).toEqual(before[1].end);
    // The width keeps the centre inside the closed SKY interval.
    state.previewSkyAreaCenter("join-chain", target, 2);
    expect(segmentsOf()[1].start).toEqual({ center: { numerator: 56, denominator: 64 }, width: before[1].start.width });
    state.commitNoteEdit();
    expect(useEditorStore.getState().past).toHaveLength(history + 2);
    expect(validateChart(useEditorStore.getState().bundle!.charts.minimal!)
      .filter((issue) => issue.objectId === "join-chain")).toEqual([]);

    // Without alignment the centre follows the pointer offset exactly and keeps the width.
    state.setSkySnapEnabled(false);
    expect(state.beginNoteEdit("精细移动端点中心")).toBe(true);
    state.previewSkyAreaCenter("join-chain", { segmentId: "join-first", endpoint: "start" }, -0.1);
    segments = segmentsOf();
    expect(rationalToNumber(segments[0].start.center)).toBeCloseTo(0.15);
    expect(segments[0].start.width).toEqual(rational(1, 8));
    state.previewSkyAreaCenter("join-chain", { segmentId: "join-first", endpoint: "start" }, -1);
    expect(segmentsOf()[0].start.center).toEqual(rational(1, 16));
    state.cancelNoteEdit();
    expect(segmentsOf()[0].start).toEqual(before[0].start);
    expect(useEditorStore.getState().past).toHaveLength(history + 2);

    state.undo();
    state.undo();
    expect(segmentsOf()).toEqual(before);
  });

  it("snaps a SkyArea centre handle without rounding its off-grid width or crossing an edge", () => {
    const state = useEditorStore.getState();
    const source = storeSkyPoint([1, 2], [1, 3]);
    state.execute("prepare centre drag", (draft) => {
      draft.charts.minimal!.notes.push(storeSkyArea("sky", [storeSkySegment("s", 0, 400_000, source)]));
    });
    const segment = () => (useEditorStore.getState().bundle!.charts.minimal!.notes[0] as SkyAreaNote).segments[0];
    const target = { segmentId: "s", endpoint: "start" as const };
    state.setSelection(["sky"], "s");
    const history = useEditorStore.getState().past.length;
    expect(state.beginNoteEdit("move centre")).toBe(true);
    for (const [delta, numerator] of [[1 / 64, 33], [-2, 11], [2, 53]]) {
      state.previewSkyAreaCenter("sky", target, delta);
      expect(segment().start).toEqual({
        center: { numerator, denominator: 64 },
        width: source.width,
      });
      expect(segment().end).toEqual(source);
    }
    state.commitNoteEdit();
    expect(useEditorStore.getState().past).toHaveLength(history + 1);
    state.undo();
    expect(segment().start).toEqual(source);
    state.redo();
    expect(segment().start.width).toEqual(source.width);
    expect(segment().start.center).toEqual(rational(53, 64));
  });

  it("uses the exact endpoint width to clamp a snapped centre close to the track edge", () => {
    const state = useEditorStore.getState();
    // 13/50 rounds to 16/64, whose half-width would incorrectly allow centres at 8/64 and 56/64.
    const source = storeSkyPoint([13, 100], [13, 50]);
    state.execute("prepare off-grid edge", (draft) => {
      draft.charts.minimal!.notes.push(storeSkyArea("sky", [storeSkySegment("s", 0, 400_000, source)]));
    });
    const end = () => (useEditorStore.getState().bundle!.charts.minimal!.notes[0] as SkyAreaNote).segments[0].end;
    const target = { segmentId: "s", endpoint: "end" as const };
    state.setSelection(["sky"], "s");
    const before = useEditorStore.getState();
    expect(state.beginNoteEdit("move centre")).toBe(true);
    state.previewSkyAreaCenter("sky", target, -1);
    expect(end()).toEqual(source);
    state.previewSkyAreaCenter("sky", target, 1 / 64);
    expect(end().center).toEqual(rational(9, 64));
    state.previewSkyAreaCenter("sky", target, 1);
    expect(end()).toEqual({ center: rational(55, 64), width: source.width });
    state.previewSkyAreaCenter("sky", target, 0.3 / 64);
    state.commitNoteEdit();
    expect(useEditorStore.getState().bundle).toBe(before.bundle);
    expect(useEditorStore.getState().past).toBe(before.past);
  });

  it("scopes a SkyArea move to the selected segment and moves everything after a whole selection", () => {
    const state = useEditorStore.getState();
    state.execute("准备分段 SkyArea", (draft) => {
      draft.charts.minimal!.notes.push(
        storeSkyArea("scope-chain", [
          storeSkySegment("scope-first", 1_000_000, 1_400_000, storeSkyPoint([1, 4], [1, 8]), storeSkyPoint([1, 2], [1, 4])),
          storeSkySegment("scope-second", 1_400_000, 1_800_000, storeSkyPoint([1, 2], [1, 4])),
          storeSkySegment("scope-third", 1_800_000, 2_200_000, storeSkyPoint([1, 2], [1, 4]), storeSkyPoint([3, 4], [1, 8])),
        ]),
        storeSkyArea("scope-single", [
          storeSkySegment("scope-only", 3_000_000, 3_400_000, storeSkyPoint([1, 2], [1, 4])),
        ]),
      );
    });
    const noteOf = (id: string) => {
      const note = useEditorStore.getState().bundle!.charts.minimal!.notes.find((item) => item.id === id);
      if (note?.type !== "field") throw new Error("Expected SkyArea");
      return note;
    };
    const before = structuredClone(noteOf("scope-chain"));
    const history = useEditorStore.getState().past.length;

    state.selectSkyAreaSegment("scope-chain", "scope-second");
    expect(useEditorStore.getState()).toMatchObject({
      selectedIds: ["scope-chain"],
      activeSkyAreaSegmentId: "scope-second",
      skyAreaSegmentScopeId: "scope-chain",
    });
    expect(state.beginNoteEdit("平移当前段")).toBe(true);
    expect(useEditorStore.getState().noteEditGesture?.skyAreaSegmentId).toBe("scope-second");
    state.previewSelectionMove(250_000, 3 / 64);
    let chain = noteOf("scope-chain");
    // Only the selected segment moves, and the chain keeps its time.
    expect(chain.segments.map(({ startUs, endUs }) => [startUs, endUs]))
      .toEqual(before.segments.map(({ startUs, endUs }) => [startUs, endUs]));
    expect(chain.segments[1].start).toEqual({ center: { numerator: 35, denominator: 64 }, width: { numerator: 16, denominator: 64 } });
    expect(chain.segments[1].end).toEqual({ center: { numerator: 35, denominator: 64 }, width: { numerator: 16, denominator: 64 } });
    expect(chain.segments[0]).toEqual(before.segments[0]);
    expect(chain.segments[2]).toEqual(before.segments[2]);
    expect(useEditorStore.getState().statusMessage).toBe("分段选择只水平移动当前段；双击 SkyArea 选中整体后可移动时间");
    state.commitNoteEdit();
    expect(useEditorStore.getState().past).toHaveLength(history + 1);

    // Time-only movement of a selected segment changes nothing and records no history.
    expect(state.beginNoteEdit("时间移动当前段")).toBe(true);
    state.previewSelectionMove(250_000, 0);
    state.commitNoteEdit();
    expect(useEditorStore.getState().past).toHaveLength(history + 1);

    state.selectWholeSkyArea("scope-chain", "scope-second");
    expect(useEditorStore.getState()).toMatchObject({
      selectedIds: ["scope-chain"],
      activeSkyAreaSegmentId: "scope-second",
      skyAreaSegmentScopeId: undefined,
    });
    const beforeWholeMove = structuredClone(noteOf("scope-chain"));
    expect(state.beginNoteEdit("整体平移")).toBe(true);
    expect(useEditorStore.getState().noteEditGesture?.skyAreaSegmentId).toBeUndefined();
    state.previewSelectionMove(250_000, -2 / 64);
    chain = noteOf("scope-chain");
    chain.segments.forEach((segment, index) => {
      const source = beforeWholeMove.segments[index];
      expect([segment.startUs, segment.endUs]).toEqual([source.startUs + 250_000, source.endUs + 250_000]);
      expect(rationalToNumber(segment.start.center)).toBeCloseTo(rationalToNumber(source.start.center) - 2 / 64);
      expect(rationalToNumber(segment.end.center)).toBeCloseTo(rationalToNumber(source.end.center) - 2 / 64);
    });
    state.commitNoteEdit();
    expect(useEditorStore.getState().past).toHaveLength(history + 2);

    // A single-segment SkyArea is its own whole chain, so a segment selection still moves time.
    state.selectSkyAreaSegment("scope-single", "scope-only");
    expect(state.beginNoteEdit("移动单段 SkyArea")).toBe(true);
    expect(useEditorStore.getState().noteEditGesture?.skyAreaSegmentId).toBeUndefined();
    state.previewSelectionMove(100_000, 0);
    state.commitNoteEdit();
    expect(noteOf("scope-single").segments[0].startUs).toBe(3_100_000);

    // Any other selection change returns to whole selection.
    state.selectSkyAreaSegment("scope-chain", "scope-first");
    state.setSelection(["scope-chain"], "scope-first");
    expect(useEditorStore.getState().skyAreaSegmentScopeId).toBeUndefined();
    state.selectSkyAreaSegment("scope-chain", "scope-first");
    state.toggleSelection("scope-single", "scope-only");
    expect(useEditorStore.getState().skyAreaSegmentScopeId).toBeUndefined();
    state.selectSkyAreaSegment("scope-chain", "scope-first");
    state.undo();
    state.setSelection([]);
    expect(useEditorStore.getState().skyAreaSegmentScopeId).toBeUndefined();
  });

  it("drags a Hold tail with ground overlap protection and one history entry", () => {
    const state = useEditorStore.getState();
    state.setTool("hold");
    const holdId = state.addAt(100_000, 2)!;
    state.setTool("tap");
    state.addAt(900_000, 2);
    const holdOf = () => {
      const note = useEditorStore.getState().bundle!.charts.minimal!.notes.find((item) => item.id === holdId);
      if (note?.type !== "hold") throw new Error("Expected Hold");
      return note;
    };
    const originalDurationUs = holdOf().durationUs;
    state.setSelection([holdId]);
    const history = useEditorStore.getState().past.length;

    expect(state.beginNoteEdit("调整 Hold 时长")).toBe(true);
    state.previewHoldEnd(holdId, 600_000);
    expect(holdOf()).toMatchObject({ timeUs: 100_000, durationUs: 500_000 });
    state.previewHoldEnd(holdId, 950_000);
    expect(holdOf().durationUs).toBe(500_000);
    expect(useEditorStore.getState().statusMessage).toBe("时长调整会导致地面按键轨道范围重叠，已保留最后的合法时长");
    // Holds occupy [start, end), so the tail may end exactly on the next same-range Tap.
    state.previewHoldEnd(holdId, 900_000);
    expect(holdOf().durationUs).toBe(800_000);
    state.previewHoldEnd(holdId, 50_000);
    expect(holdOf().durationUs).toBe(1);
    state.previewHoldEnd(holdId, 700_000.4);
    expect(holdOf().durationUs).toBe(600_000);
    state.commitNoteEdit();
    expect(useEditorStore.getState().past).toHaveLength(history + 1);

    state.undo();
    expect(holdOf().durationUs).toBe(originalDurationUs);
    state.redo();
    expect(holdOf().durationUs).toBe(600_000);

    expect(state.beginNoteEdit("取消 Hold 时长")).toBe(true);
    state.previewHoldEnd(holdId, 800_000);
    expect(holdOf().durationUs).toBe(700_000);
    state.cancelNoteEdit();
    expect(holdOf().durationUs).toBe(600_000);
    expect(useEditorStore.getState().past).toHaveLength(history + 1);
  });

  it("previews aligned SKY drags only on discrete grid positions", () => {
    const state = useEditorStore.getState();
    state.execute("准备离散水平拖动", (draft) => {
      draft.charts.minimal!.notes.push(
        {
          id: "discrete-flick",
          type: "flick",
          timeUs: 100_000,
          center: { numerator: 20, denominator: 64 },
          width: { numerator: 16, denominator: 64 },
          direction: "left",
        },
        {
          id: "offgrid-flick",
          type: "flick",
          timeUs: 200_000,
          center: rational(3, 10),
          width: rational(1, 4),
          direction: "right",
        },
      );
    });
    const flickOf = (id: string) => {
      const note = useEditorStore.getState().bundle!.charts.minimal!.notes.find((item) => item.id === id);
      if (note?.type !== "flick") throw new Error("Expected Flick");
      return note;
    };

    state.setSelection(["discrete-flick"]);
    const historyBefore = useEditorStore.getState().past.length;
    expect(state.beginNoteEdit("离散水平拖动")).toBe(true);
    const centers: string[] = [];
    for (const units of [0.1, 0.3, 0.49, 0.6, 1.2, 1.49, 1.8, 0.2, -0.7, -2.4]) {
      state.previewSelectionMove(25_000, units / 64);
      const flick = flickOf("discrete-flick");
      expect(flick.timeUs).toBe(125_000);
      expect(flick.width).toEqual({ numerator: 16, denominator: 64 });
      centers.push(`${flick.center.numerator}/${flick.center.denominator}`);
    }
    expect(centers).toEqual([
      "20/64", "20/64", "20/64", "21/64", "21/64", "21/64", "22/64", "20/64", "19/64", "18/64",
    ]);
    state.previewSelectionMove(0, 0.2 / 64);
    state.commitNoteEdit();
    expect(useEditorStore.getState().past).toHaveLength(historyBefore);
    expect(flickOf("discrete-flick").center).toEqual({ numerator: 20, denominator: 64 });

    state.setSelection(["offgrid-flick"]);
    expect(state.beginNoteEdit("离散水平拖动偏离网格的 Flick")).toBe(true);
    state.previewSelectionMove(50_000, 0.4 / 64);
    expect(flickOf("offgrid-flick")).toMatchObject({
      timeUs: 250_000,
      center: rational(3, 10),
      width: rational(1, 4),
    });
    state.previewSelectionMove(50_000, -0.8 / 64);
    expect(flickOf("offgrid-flick")).toMatchObject({
      center: { numerator: 19, denominator: 64 },
      width: { numerator: 16, denominator: 64 },
    });
    state.previewSelectionMove(50_000, 0.8 / 64);
    expect(flickOf("offgrid-flick").center).toEqual({ numerator: 20, denominator: 64 });
    state.commitNoteEdit();
    expect(useEditorStore.getState().past).toHaveLength(historyBefore + 1);
    expect(flickOf("offgrid-flick").center).toEqual({ numerator: 20, denominator: 64 });
  });

  it("keeps normalized track speed as a session-only preference", () => {
    useEditorStore.getState().setTrackSpeed(7.26);
    expect(useEditorStore.getState().trackSpeed).toBe(7.3);

    useEditorStore.getState().createProject("forbidden", "12", "Difficulty Test");
    expect(useEditorStore.getState().trackSpeed).toBe(7.3);
    expect(useEditorStore.getState().bundle?.charts.forbidden).not.toHaveProperty("trackSpeed");

    useEditorStore.getState().setTrackSpeed(-1);
    expect(useEditorStore.getState().trackSpeed).toBe(0.5);
  });

  it("accepts only normalized playback rates without changing document history", () => {
    const historyLength = useEditorStore.getState().past.length;
    useEditorStore.getState().setPlaybackRate(1.236);
    expect(useEditorStore.getState().playbackRate).toBe(1.24);
    useEditorStore.getState().setPlaybackRate(10);
    expect(useEditorStore.getState().playbackRate).toBe(1.24);
    useEditorStore.getState().setPlaybackRate(-1);
    expect(useEditorStore.getState().playbackRate).toBe(1.24);
    expect(useEditorStore.getState().past).toHaveLength(historyLength);
  });

  it("creates Hold and SkyArea durations as one BPM-aware quarter note", () => {
    useEditorStore.getState().execute("设置 BPM", (draft) => {
      draft.charts.minimal!.baseTiming.bpmMicro = 120_000_000;
    });

    useEditorStore.getState().setTool("hold");
    useEditorStore.getState().addAt(0, 2);
    const hold = useEditorStore.getState().bundle?.charts.minimal?.notes[0];
    expect(hold?.type).toBe("hold");
    if (hold?.type === "hold") expect(hold.durationUs).toBe(500_000);

    useEditorStore.getState().setTool("sky-area");
    useEditorStore.getState().addAt(0, 0.5);
    const skyArea = useEditorStore.getState().bundle?.charts.minimal?.notes[1];
    expect(skyArea?.type).toBe("field");
    if (skyArea?.type === "field") {
      expect(skyArea.segments[0].endUs - skyArea.segments[0].startUs).toBe(500_000);
    }
  });

  it("keeps SkyArea segment durations and geometry independent while shifting the time chain", () => {
    useEditorStore.getState().execute("设置 BPM", (draft) => {
      draft.charts.minimal!.baseTiming.bpmMicro = 120_000_000;
    });
    useEditorStore.getState().setSkySnapEnabled(false);
    useEditorStore.getState().setTool("sky-area");
    const noteId = useEditorStore.getState().addAt(0, 0.5)!;
    useEditorStore.getState().appendSkyAreaSegment(noteId);

    let skyArea = useEditorStore.getState().bundle?.charts.minimal?.notes[0];
    expect(skyArea?.type).toBe("field");
    if (skyArea?.type !== "field") return;
    const [firstId, secondId] = skyArea.segments.map((segment) => segment.id);

    useEditorStore.getState().setSkyAreaSegmentDuration(noteId, firstId, 1_000_000);
    skyArea = useEditorStore.getState().bundle?.charts.minimal?.notes[0];
    if (skyArea?.type !== "field") return;
    expect(skyArea.segments.map(({ startUs, endUs }) => [startUs, endUs])).toEqual([
      [0, 1_000_000],
      [1_000_000, 1_500_000],
    ]);

    useEditorStore.getState().updateNote(noteId, (note) => {
      if (note.type !== "field") return;
      note.segments[1].start.center = { numerator: 3, denominator: 4 };
      note.segments[1].start.width = { numerator: 1, denominator: 10 };
    });
    skyArea = useEditorStore.getState().bundle?.charts.minimal?.notes[0];
    if (skyArea?.type !== "field") return;
    expect(skyArea.segments[0].end.center).toEqual({ numerator: 1, denominator: 2 });
    expect(skyArea.segments[0].end.width).toEqual({ numerator: 1, denominator: 4 });
    expect(skyArea.segments[1].start.center).toEqual({ numerator: 3, denominator: 4 });
    expect(skyArea.segments[1].start.width).toEqual({ numerator: 1, denominator: 10 });

    useEditorStore.getState().moveSkyAreaStart(noteId, 250_000);
    skyArea = useEditorStore.getState().bundle?.charts.minimal?.notes[0];
    if (skyArea?.type !== "field") return;
    expect(skyArea.segments.map(({ startUs, endUs }) => [startUs, endUs])).toEqual([
      [250_000, 1_250_000],
      [1_250_000, 1_750_000],
    ]);

    useEditorStore.getState().removeSkyAreaSegment(noteId, firstId);
    skyArea = useEditorStore.getState().bundle?.charts.minimal?.notes[0];
    if (skyArea?.type !== "field") return;
    expect(skyArea.segments).toHaveLength(1);
    expect(skyArea.segments[0].id).toBe(secondId);
    expect([skyArea.segments[0].startUs, skyArea.segments[0].endUs]).toEqual([250_000, 750_000]);
  });

  it("previews a SkyArea tail from the gesture snapshot and coalesces it into one command", () => {
    useEditorStore.getState().setTool("sky-area");
    const noteId = useEditorStore.getState().addAt(0, 0.5)!;
    const secondId = useEditorStore.getState().appendSkyAreaSegment(noteId)!;
    let skyArea = useEditorStore.getState().bundle?.charts.minimal?.notes[0];
    if (skyArea?.type !== "field") throw new Error("Expected SkyArea");
    const firstId = skyArea.segments[0].id;
    const originalTimes = skyArea.segments.map(({ startUs, endUs }) => [startUs, endUs]);
    const suffixGeometry = structuredClone(skyArea.segments[1]);
    const suffixDurationUs = suffixGeometry.endUs - suffixGeometry.startUs;
    const historyLength = useEditorStore.getState().past.length;

    expect(useEditorStore.getState().beginNoteEdit("调整 SkyArea 时长")).toBe(true);
    useEditorStore.getState().previewSkyAreaSegmentEnd(noteId, firstId, 800_000);
    useEditorStore.getState().previewSkyAreaSegmentEnd(noteId, firstId, 900_000);
    useEditorStore.getState().commitNoteEdit();

    skyArea = useEditorStore.getState().bundle?.charts.minimal?.notes[0];
    if (skyArea?.type !== "field") throw new Error("Expected SkyArea");
    expect(skyArea.segments.map(({ startUs, endUs }) => [startUs, endUs])).toEqual([
      [0, 900_000],
      [900_000, 900_000 + suffixDurationUs],
    ]);
    expect(skyArea.segments[1]).toMatchObject({
      id: secondId,
      start: suffixGeometry.start,
      end: suffixGeometry.end,
      leftEasing: suffixGeometry.leftEasing,
      rightEasing: suffixGeometry.rightEasing,
    });
    expect(useEditorStore.getState().past).toHaveLength(historyLength + 1);

    useEditorStore.getState().undo();
    skyArea = useEditorStore.getState().bundle?.charts.minimal?.notes[0];
    if (skyArea?.type !== "field") throw new Error("Expected SkyArea");
    expect(skyArea.segments.map(({ startUs, endUs }) => [startUs, endUs])).toEqual(originalTimes);

    useEditorStore.getState().redo();
    useEditorStore.getState().markSaved();
    expect(useEditorStore.getState().beginNoteEdit("调整 SkyArea 时长")).toBe(true);
    useEditorStore.getState().previewSkyAreaSegmentEnd(noteId, firstId, -1_000_000);
    skyArea = useEditorStore.getState().bundle?.charts.minimal?.notes[0];
    if (skyArea?.type !== "field") throw new Error("Expected SkyArea");
    expect(skyArea.segments[0].endUs).toBe(1);
    expect(skyArea.segments[1]).toMatchObject({ startUs: 1, endUs: 1 + suffixDurationUs });
    useEditorStore.getState().cancelNoteEdit();
    skyArea = useEditorStore.getState().bundle?.charts.minimal?.notes[0];
    if (skyArea?.type !== "field") throw new Error("Expected SkyArea");
    expect(skyArea.segments[0].endUs).toBe(900_000);
    expect(useEditorStore.getState().past).toHaveLength(historyLength + 1);
    expect(useEditorStore.getState().dirty).toBe(false);

    expect(useEditorStore.getState().beginNoteEdit("调整 SkyArea 时长")).toBe(true);
    useEditorStore.getState().previewSkyAreaSegmentEnd(noteId, firstId, 900_000);
    useEditorStore.getState().commitNoteEdit();
    expect(useEditorStore.getState().past).toHaveLength(historyLength + 1);
    expect(useEditorStore.getState().dirty).toBe(false);
  });

  it("keeps sub-millisecond SkyArea tail previews exact across repeated moves", () => {
    const state = useEditorStore.getState();
    state.setSkySnapEnabled(false);
    state.execute("准备微秒级 SkyArea 时长", (draft) => {
      draft.charts.minimal!.notes.push(storeSkyArea("micro-tail", [
        storeSkySegment(
          "micro-first",
          123_457,
          571_499,
          storeSkyPoint([1, 2], [1, 5]),
        ),
        storeSkySegment(
          "micro-second",
          571_499,
          1_000_003,
          storeSkyPoint([1, 2], [1, 5]),
        ),
      ]));
    });
    state.setSelection(["micro-tail"], "micro-first");
    const originalTimes = useEditorStore.getState().bundle!.charts.minimal!.notes
      .find((note) => note.id === "micro-tail");
    if (!originalTimes || originalTimes.type !== "field") throw new Error("Expected microsecond SkyArea");
    const original = originalTimes.segments.map(({ startUs, endUs }) => [startUs, endUs]);
    const historyLength = useEditorStore.getState().past.length;

    expect(state.beginNoteEdit("调整微秒级 SkyArea 时长")).toBe(true);
    state.previewSkyAreaSegmentEnd("micro-tail", "micro-first", 571_500.49);
    state.previewSkyAreaSegmentEnd("micro-tail", "micro-first", 571_501.51);
    state.commitNoteEdit();

    let chart = useEditorStore.getState().bundle!.charts.minimal!;
    let skyArea = chart.notes.find((note) => note.id === "micro-tail");
    if (!skyArea || skyArea.type !== "field") throw new Error("Expected microsecond SkyArea");
    expect(skyArea.segments.map(({ startUs, endUs }) => [startUs, endUs])).toEqual([
      [123_457, 571_502],
      [571_502, 1_000_006],
    ]);
    expect(useEditorStore.getState().past).toHaveLength(historyLength + 1);

    useEditorStore.getState().undo();
    chart = useEditorStore.getState().bundle!.charts.minimal!;
    skyArea = chart.notes.find((note) => note.id === "micro-tail");
    expect(skyArea?.type === "field" && skyArea.segments.map(({ startUs, endUs }) => [startUs, endUs]))
      .toEqual(original);
    useEditorStore.getState().redo();
    chart = useEditorStore.getState().bundle!.charts.minimal!;
    skyArea = chart.notes.find((note) => note.id === "micro-tail");
    expect(skyArea?.type === "field" && skyArea.segments.map(({ startUs, endUs }) => [startUs, endUs]))
      .toEqual([[123_457, 571_502], [571_502, 1_000_006]]);
  });

  it("coalesces a note gesture into one undo entry and restores it on cancel", () => {
    const noteId = useEditorStore.getState().addAt(250_000, 2)!;
    const historyLength = useEditorStore.getState().past.length;
    expect(useEditorStore.getState().beginNoteEdit("移动按键")).toBe(true);
    useEditorStore.getState().previewNoteMove(noteId, 100_000, 2);
    useEditorStore.getState().previewNoteMove(noteId, 200_000, 3);
    useEditorStore.getState().commitNoteEdit();

    let note = useEditorStore.getState().bundle?.charts.minimal?.notes[0];
    expect(note).toMatchObject({ type: "tap", timeUs: 450_000, laneStart: 5 });
    expect(useEditorStore.getState().past).toHaveLength(historyLength + 1);
    useEditorStore.getState().undo();
    note = useEditorStore.getState().bundle?.charts.minimal?.notes[0];
    expect(note).toMatchObject({ type: "tap", timeUs: 250_000, laneStart: 2 });

    useEditorStore.getState().redo();
    expect(useEditorStore.getState().beginNoteEdit("移动按键")).toBe(true);
    useEditorStore.getState().previewNoteMove(noteId, -50_000, -3);
    useEditorStore.getState().cancelNoteEdit();
    note = useEditorStore.getState().bundle?.charts.minimal?.notes[0];
    expect(note).toMatchObject({ type: "tap", timeUs: 450_000, laneStart: 5 });
    expect(useEditorStore.getState().past).toHaveLength(historyLength + 1);
  });

  it("pins batch movement membership when the selection changes during a gesture", () => {
    const firstId = useEditorStore.getState().addAt(100_000, 1)!;
    useEditorStore.getState().setTool("tap");
    const secondId = useEditorStore.getState().addAt(200_000, 2)!;
    useEditorStore.getState().setSelection([firstId, secondId]);
    expect(useEditorStore.getState().beginNoteEdit("稳定批量移动")).toBe(true);

    // Simulate a focus/viewport-driven selection update while the drag is live.
    useEditorStore.getState().setSelection([firstId]);
    useEditorStore.getState().previewSelectionMove(300_000, 0);
    useEditorStore.getState().commitNoteEdit();

    const chart = useEditorStore.getState().bundle?.charts.minimal;
    expect(chart?.notes.find((note) => note.id === firstId)).toMatchObject({ timeUs: 400_000 });
    expect(chart?.notes.find((note) => note.id === secondId)).toMatchObject({ timeUs: 500_000 });
  });

  it("merges selected near-contiguous SkyAreas as one undoable note", () => {
    useEditorStore.getState().execute("准备 SkyArea 合并", (draft) => {
      draft.charts.minimal!.notes.push(
        { id: "merge-before", type: "tap", timeUs: 0, laneStart: 0, laneSpan: 1 },
        storeSkyArea("merge-next", [storeSkySegment(
          "merge-next-segment",
          202_000,
          302_000,
          storeSkyPoint([3, 5], [1, 5]),
          storeSkyPoint([3, 5], [1, 5]),
        )], 22),
        storeSkyArea("merge-first", [
          storeSkySegment(
            "merge-first-segment",
            100_000,
            200_000,
            storeSkyPoint([1, 2], [1, 5]),
            storeSkyPoint([1, 2], [1, 5]),
          ),
        ], 11),
        { id: "merge-after", type: "tap", timeUs: 400_000, laneStart: 5, laneSpan: 1 },
      );
    });
    const historyLength = useEditorStore.getState().past.length;
    useEditorStore.getState().setSelection(["merge-next", "merge-first"]);

    expect(useEditorStore.getState().mergeSelectedSkyAreas()).toBe(true);
    let state = useEditorStore.getState();
    expect(state.past).toHaveLength(historyLength + 1);
    expect(state.selectedIds).toEqual(["merge-first"]);
    expect(state.activeSkyAreaSegmentId).toBeUndefined();
    expect(state.bundle?.charts.minimal?.notes.map((note) => note.id)).toEqual([
      "merge-before",
      "merge-first",
      "merge-after",
    ]);
    const merged = state.bundle?.charts.minimal?.notes.find((note) => note.id === "merge-first");
    expect(merged).toMatchObject({ id: "merge-first", type: "field", nativeGroupId: 11 });
    if (merged?.type === "field") {
      expect(merged.segments.map((segment) => segment.id)).toEqual([
        "merge-first-segment",
        "merge-next-segment",
      ]);
      expect(merged.segments.map(({ startUs, endUs }) => [startUs, endUs])).toEqual([
        [100_000, 200_000],
        [202_000, 302_000],
      ]);
      expect(merged.segments[0].end).toEqual(storeSkyPoint([1, 2], [1, 5]));
      expect(merged.segments[1].start).toEqual(storeSkyPoint([3, 5], [1, 5]));
    }

    useEditorStore.getState().undo();
    state = useEditorStore.getState();
    expect(state.bundle?.charts.minimal?.notes.map((note) => note.id)).toEqual([
      "merge-before",
      "merge-next",
      "merge-first",
      "merge-after",
    ]);
    expect(state.selectedIds).toEqual([]);

    useEditorStore.getState().redo();
    state = useEditorStore.getState();
    expect(state.bundle?.charts.minimal?.notes.map((note) => note.id)).toEqual([
      "merge-before",
      "merge-first",
      "merge-after",
    ]);
    expect(state.bundle?.charts.minimal?.notes.find((note) => note.id === "merge-first"))
      .toMatchObject({ nativeGroupId: 11 });
  });

  it("selects the clicked SkyArea segment and splits from its start", () => {
    useEditorStore.getState().execute("准备 SkyArea 拆分", (draft) => {
      draft.charts.minimal!.notes.push(storeSkyArea("split-chain", [
        storeSkySegment("split-first", 0, 100_000, storeSkyPoint([1, 2], [1, 5])),
        storeSkySegment("split-second", 100_000, 250_000, storeSkyPoint([1, 3], [1, 4])),
        storeSkySegment("split-third", 250_000, 400_000, storeSkyPoint([2, 3], [1, 4])),
      ], 77));
    });
    const state = useEditorStore.getState();
    state.setSelection(["split-chain"], "split-second");
    expect(useEditorStore.getState().activeSkyAreaSegmentId).toBe("split-second");
    const historyLength = useEditorStore.getState().past.length;

    expect(state.splitSelectedSkyArea()).toBe(true);
    let next = useEditorStore.getState();
    expect(next.past).toHaveLength(historyLength + 1);
    expect(next.selectedIds).toHaveLength(1);
    expect(next.activeSkyAreaSegmentId).toBe("split-second");
    const notes = next.bundle!.charts.minimal!.notes.filter((note) => note.type === "field");
    expect(notes).toHaveLength(2);
    expect(notes[0]).toMatchObject({ id: "split-chain", nativeGroupId: 77 });
    expect(notes[1]).toMatchObject({ id: next.selectedIds[0], nativeGroupId: undefined });
    if (notes[0].type === "field" && notes[1].type === "field") {
      expect(notes[0].segments.map((segment) => segment.id)).toEqual(["split-first"]);
      expect(notes[1].segments.map((segment) => segment.id)).toEqual(["split-second", "split-third"]);
    }
    const exported = exportNativeChart(next.bundle!.charts.minimal!).text
      .split("\n")
      .filter((line) => line.startsWith("skyarea("));
    expect(new Set(exported.map((line) => line.slice(line.lastIndexOf(",") + 1, -1)))).toEqual(new Set(["77", "0"]));

    useEditorStore.getState().undo();
    next = useEditorStore.getState();
    expect(next.bundle!.charts.minimal!.notes.filter((note) => note.type === "field")).toHaveLength(1);
    useEditorStore.getState().redo();
    next = useEditorStore.getState();
    expect(next.bundle!.charts.minimal!.notes.filter((note) => note.type === "field")).toHaveLength(2);
  });

  it("rejects SkyArea splits without changing chart history or selection", () => {
    useEditorStore.getState().execute("准备受保护的 SkyArea 拆分", (draft) => {
      draft.charts.minimal!.notes.push(
        storeSkyArea("protected-chain", [
          storeSkySegment("protected-first", 0, 100_000, storeSkyPoint([1, 2], [1, 5])),
          storeSkySegment("protected-second", 100_000, 200_000, storeSkyPoint([1, 2], [1, 5])),
        ]),
        storeSkyArea("single-chain", [
          storeSkySegment("single-segment", 300_000, 400_000, storeSkyPoint([1, 2], [1, 5])),
        ]),
        { id: "split-tap", type: "tap", timeUs: 500_000, laneStart: 2, laneSpan: 1 },
      );
    });
    const state = useEditorStore.getState();
    const historyLength = state.past.length;
    state.setSelection(["protected-chain"], "protected-first");
    const firstSelection = [...useEditorStore.getState().selectedIds];
    expect(state.splitSelectedSkyArea()).toBe(false);
    expect(useEditorStore.getState().selectedIds).toEqual(firstSelection);
    expect(useEditorStore.getState().past).toHaveLength(historyLength);

    state.setSelection(["protected-chain"], "protected-second");
    state.setPlaying(true);
    const playingSelection = [...useEditorStore.getState().selectedIds];
    expect(state.splitSelectedSkyArea()).toBe(false);
    expect(useEditorStore.getState().selectedIds).toEqual(playingSelection);
    state.setPlaying(false);

    expect(state.beginNoteEdit("阻止 SkyArea 拆分")).toBe(true);
    const gestureSelection = [...useEditorStore.getState().selectedIds];
    expect(state.splitSelectedSkyArea()).toBe(false);
    expect(useEditorStore.getState().selectedIds).toEqual(gestureSelection);
    state.cancelNoteEdit();

    state.setSelection(["single-chain"]);
    const singleSelection = [...useEditorStore.getState().selectedIds];
    expect(state.splitSelectedSkyArea()).toBe(false);
    expect(useEditorStore.getState().selectedIds).toEqual(singleSelection);
    state.setSelection(["protected-chain", "split-tap"]);
    const mixedSelection = [...useEditorStore.getState().selectedIds];
    expect(state.splitSelectedSkyArea()).toBe(false);
    expect(useEditorStore.getState().selectedIds).toEqual(mixedSelection);
    expect(useEditorStore.getState().past).toHaveLength(historyLength);
  });

  it("rejects invalid, mixed, playing, and in-progress SkyArea merges without history", () => {
    useEditorStore.getState().execute("准备无效 SkyArea 合并", (draft) => {
      draft.charts.minimal!.notes.push(
        storeSkyArea("invalid-first", [storeSkySegment(
          "invalid-first-segment",
          0,
          100_000,
          storeSkyPoint([1, 2], [1, 5]),
        )]),
        storeSkyArea("invalid-gap", [storeSkySegment(
          "invalid-gap-segment",
          102_001,
          200_000,
          storeSkyPoint([1, 2], [1, 5]),
        )]),
        { id: "invalid-tap", type: "tap", timeUs: 300_000, laneStart: 2, laneSpan: 1 },
      );
    });
    useEditorStore.getState().setSelection(["invalid-first", "invalid-gap"]);
    const before = useEditorStore.getState().bundle;
    const historyLength = useEditorStore.getState().past.length;
    expect(useEditorStore.getState().mergeSelectedSkyAreas()).toBe(false);
    expect(useEditorStore.getState().bundle).toBe(before);
    expect(useEditorStore.getState().past).toHaveLength(historyLength);

    useEditorStore.getState().setSelection(["invalid-first", "invalid-tap"]);
    expect(useEditorStore.getState().mergeSelectedSkyAreas()).toBe(false);
    expect(useEditorStore.getState().bundle).toBe(before);
    expect(useEditorStore.getState().past).toHaveLength(historyLength);

    useEditorStore.getState().setSelection(["invalid-first"]);
    expect(useEditorStore.getState().mergeSelectedSkyAreas()).toBe(false);
    expect(useEditorStore.getState().past).toHaveLength(historyLength);

    useEditorStore.getState().setSelection(["invalid-first", "invalid-gap"]);
    useEditorStore.getState().setPlaying(true);
    expect(useEditorStore.getState().mergeSelectedSkyAreas()).toBe(false);
    expect(useEditorStore.getState().bundle).toBe(before);
    expect(useEditorStore.getState().past).toHaveLength(historyLength);
    useEditorStore.getState().setPlaying(false);

    expect(useEditorStore.getState().beginNoteEdit("阻止 SkyArea 合并")).toBe(true);
    expect(useEditorStore.getState().mergeSelectedSkyAreas()).toBe(false);
    expect(useEditorStore.getState().bundle).toBe(before);
    expect(useEditorStore.getState().past).toHaveLength(historyLength);
    useEditorStore.getState().cancelNoteEdit();
  });

  it("uses the high-BPM one-millisecond tolerance without rewriting source times", () => {
    const state = useEditorStore.getState();
    state.execute("准备高 BPM SkyArea 容差", (draft) => {
      const chart = draft.charts.minimal!;
      chart.baseTiming.bpmMicro = 300_000_000;
      chart.notes.push(
        storeSkyArea("high-reject-first", [storeSkySegment(
          "high-reject-first-segment",
          0,
          100_000,
          storeSkyPoint([1, 2], [1, 5]),
        )]),
        storeSkyArea("high-reject-next", [storeSkySegment(
          "high-reject-next-segment",
          101_001,
          201_001,
          storeSkyPoint([1, 2], [1, 5]),
        )]),
        storeSkyArea("high-accept-first", [storeSkySegment(
          "high-accept-first-segment",
          300_000,
          400_000,
          storeSkyPoint([1, 2], [1, 5]),
        )]),
        storeSkyArea("high-accept-next", [storeSkySegment(
          "high-accept-next-segment",
          401_000,
          501_000,
          storeSkyPoint([1, 2], [1, 5]),
        )]),
      );
    });

    state.setSelection(["high-reject-first", "high-reject-next"]);
    const beforeRejected = useEditorStore.getState().bundle;
    const rejectedHistory = useEditorStore.getState().past.length;
    expect(state.mergeSelectedSkyAreas()).toBe(false);
    expect(useEditorStore.getState().bundle).toBe(beforeRejected);
    expect(useEditorStore.getState().past).toHaveLength(rejectedHistory);

    state.setSelection(["high-accept-first", "high-accept-next"]);
    const acceptedHistory = useEditorStore.getState().past.length;
    expect(useEditorStore.getState().mergeSelectedSkyAreas()).toBe(true);
    const merged = useEditorStore.getState().bundle!.charts.minimal!.notes
      .find((note) => note.id === "high-accept-first");
    expect(merged?.type).toBe("field");
    if (merged?.type === "field") {
      expect(merged.segments.map(({ startUs, endUs }) => [startUs, endUs])).toEqual([
        [300_000, 400_000],
        [401_000, 501_000],
      ]);
    }
    expect(useEditorStore.getState().past).toHaveLength(acceptedHistory + 1);
  });

  it("moves an entire SkyArea while preserving durations and resizes one endpoint symmetrically", () => {
    useEditorStore.getState().setSkySnapEnabled(false);
    useEditorStore.getState().setTool("sky-area");
    const noteId = useEditorStore.getState().addAt(0, 0.5)!;
    const segmentId = useEditorStore.getState().appendSkyAreaSegment(noteId)!;
    expect(useEditorStore.getState().beginNoteEdit("移动 SkyArea")).toBe(true);
    useEditorStore.getState().previewNoteMove(noteId, 250_000, 0.4);
    useEditorStore.getState().commitNoteEdit();

    let skyArea = useEditorStore.getState().bundle?.charts.minimal?.notes[0];
    if (skyArea?.type !== "field") throw new Error("Expected SkyArea");
    const durations = skyArea.segments.map((segment) => segment.endUs - segment.startUs);
    expect(durations[0]).toBeGreaterThan(0);
    expect(durations[1]).toBe(durations[0]);
    expect(skyArea.segments[0].startUs).toBe(250_000);
    expect(skyArea.segments[1].startUs).toBe(250_000 + durations[0]);
    expect(skyArea.segments[0].start.center).toEqual({ numerator: 7, denominator: 8 });

    const startBeforeResize = structuredClone(skyArea.segments[1].start);
    const unchanged = structuredClone(skyArea.segments[1].end);
    const unchangedPreviousEndpoint = structuredClone(skyArea.segments[0].end);
    expect(useEditorStore.getState().beginNoteEdit("调整 SkyArea 宽度")).toBe(true);
    useEditorStore.getState().previewSkyResize(noteId, "left", 0.8, { segmentId, endpoint: "start" });
    useEditorStore.getState().commitNoteEdit();
    skyArea = useEditorStore.getState().bundle?.charts.minimal?.notes[0];
    if (skyArea?.type !== "field") throw new Error("Expected SkyArea");
    expect(skyArea.segments[1].start.center).toEqual(startBeforeResize.center);
    expect(rationalToNumber(skyArea.segments[1].start.width)).toBeCloseTo(0.15);
    expect(
      rationalToNumber(skyArea.segments[1].start.center)
      - rationalToNumber(skyArea.segments[1].start.width) / 2,
    ).toBeCloseTo(0.8);
    expect(
      rationalToNumber(skyArea.segments[1].start.center)
      + rationalToNumber(skyArea.segments[1].start.width) / 2,
    ).toBeCloseTo(0.95);
    expect(skyArea.segments[1].end).toEqual(unchanged);
    expect(skyArea.segments[0].end).toEqual(unchangedPreviousEndpoint);
  });

  it("keeps Flick and SkyArea boundary gestures valid and commits each gesture once", () => {
    useEditorStore.getState().setSkySnapEnabled(false);
    useEditorStore.getState().execute("准备 SKY 边界精度回归", (draft) => {
      draft.charts.minimal!.notes.push(
        {
          id: "boundary-flick",
          type: "flick",
          timeUs: 0,
          center: rational(540_001, 1_000_000),
          width: rational(919_999, 1_000_000),
          direction: "left",
        },
        {
          id: "boundary-field",
          type: "field",
          segments: [{
            id: "boundary-segment",
            startUs: 0,
            endUs: 500_000,
            start: { center: rational(540_001, 1_000_000), width: rational(919_999, 1_000_000) },
            end: { center: rational(1, 2), width: rational(2, 3) },
            leftEasing: "linear",
            rightEasing: "linear",
          }],
        },
        {
          id: "fraction-flick",
          type: "flick",
          timeUs: 750_000,
          center: rational(1, 2),
          width: rational(2, 3),
          direction: "right",
        },
        {
          id: "fraction-field",
          type: "field",
          segments: [{
            id: "fraction-segment",
            startUs: 750_000,
            endUs: 1_250_000,
            start: { center: rational(1, 4), width: rational(1, 4) },
            end: { center: rational(1, 3), width: rational(1, 4) },
            leftEasing: "linear",
            rightEasing: "linear",
          }],
        },
      );
    });

    useEditorStore.getState().setSelection(["boundary-flick"]);
    const flickHistory = useEditorStore.getState().past.length;
    expect(useEditorStore.getState().beginNoteEdit("调整 Flick 宽度")).toBe(true);
    for (const edge of [0.080_001, 0.080_001_4, 0.080_001_5]) {
      useEditorStore.getState().previewSkyResize("boundary-flick", "left", edge);
      const chart = useEditorStore.getState().bundle!.charts.minimal!;
      expect(validateChart(chart).filter((issue) => issue.objectId === "boundary-flick")).toEqual([]);
    }
    useEditorStore.getState().commitNoteEdit();
    expect(useEditorStore.getState().past).toHaveLength(flickHistory + 1);

    useEditorStore.getState().setSelection(["boundary-field"], "boundary-segment");
    const resizeCases = [
      { edge: "left" as const, endpoint: "start" as const, requested: 0.080_001 },
      { edge: "right" as const, endpoint: "start" as const, requested: 0.919_999 },
      { edge: "left" as const, endpoint: "end" as const, requested: 0.2 },
      { edge: "right" as const, endpoint: "end" as const, requested: 0.8 },
    ];
    for (const resize of resizeCases) {
      const fieldHistory = useEditorStore.getState().past.length;
      const fieldBefore = useEditorStore.getState().bundle!.charts.minimal!.notes
        .find((note) => note.id === "boundary-field");
      if (!fieldBefore || fieldBefore.type !== "field") throw new Error("Expected boundary SkyArea");
      const untouchedEndpoint = resize.endpoint === "start"
        ? structuredClone(fieldBefore.segments[0].end)
        : structuredClone(fieldBefore.segments[0].start);
      const resizedEndpointBefore = structuredClone(fieldBefore.segments[0][resize.endpoint]);
      expect(useEditorStore.getState().beginNoteEdit("调整 SkyArea 宽度")).toBe(true);
      useEditorStore.getState().previewSkyResize(
        "boundary-field",
        resize.edge,
        resize.requested,
        { segmentId: "boundary-segment", endpoint: resize.endpoint },
      );
      const chart = useEditorStore.getState().bundle!.charts.minimal!;
      expect(validateChart(chart).filter((issue) => issue.objectId === "boundary-field")).toEqual([]);
      const fieldAfter = chart.notes.find((note) => note.id === "boundary-field");
      if (!fieldAfter || fieldAfter.type !== "field") throw new Error("Expected boundary SkyArea");
      const resizedEndpoint = fieldAfter.segments[0][resize.endpoint];
      expect(resizedEndpoint.center).toEqual(resizedEndpointBefore.center);
      expect(rationalToNumber(resizedEndpoint.width)).toBeGreaterThanOrEqual(0.01);
      expect(resize.endpoint === "start" ? fieldAfter.segments[0].end : fieldAfter.segments[0].start)
        .toEqual(untouchedEndpoint);
      useEditorStore.getState().commitNoteEdit();
      expect(useEditorStore.getState().past).toHaveLength(fieldHistory + 1);
    }

    useEditorStore.getState().setSelection(["fraction-flick", "fraction-field"]);
    const moveHistory = useEditorStore.getState().past.length;
    expect(useEditorStore.getState().beginNoteEdit("移动 SKY 对象")).toBe(true);
    useEditorStore.getState().previewSelectionMove(0, 1);
    const chart = useEditorStore.getState().bundle!.charts.minimal!;
    expect(validateChart(chart).filter((issue) => (
      issue.objectId === "fraction-flick" || issue.objectId === "fraction-field"
    ))).toEqual([]);
    const movedFlick = chart.notes.find((note) => note.id === "fraction-flick");
    const movedField = chart.notes.find((note) => note.id === "fraction-field");
    expect(movedFlick?.type === "flick" && movedFlick.center).not.toEqual(rational(1, 2));
    expect(movedFlick?.type === "flick" && movedFlick.width).toEqual(rational(2, 3));
    expect(movedField?.type === "field" && movedField.segments[0].start.width).toEqual(rational(1, 4));
    expect(movedField?.type === "field" && movedField.segments[0].end.width).toEqual(rational(1, 4));
    useEditorStore.getState().commitNoteEdit();
    expect(useEditorStore.getState().past).toHaveLength(moveHistory + 1);
  });

  it("clamps Flick placement at both SKY edges", () => {
    useEditorStore.getState().setTool("flick-left");
    useEditorStore.getState().addAt(0, 0);
    useEditorStore.getState().addAt(100_000, 1);
    const chart = useEditorStore.getState().bundle!.charts.minimal!;
    expect(validateChart(chart).filter((issue) => issue.code === "flick.bounds")).toEqual([]);
  });

  it("moves selected notes and control events through time while silently ignoring horizontal input", () => {
    const tapId = useEditorStore.getState().addAt(100_000, 2)!;
    useEditorStore.getState().setTool("tempo");
    const eventId = useEditorStore.getState().addAt(200_000, 0)!;
    useEditorStore.getState().setSelection([tapId, eventId]);
    const historyLength = useEditorStore.getState().past.length;
    expect(useEditorStore.getState().beginNoteEdit("批量移动")).toBe(true);
    useEditorStore.getState().previewSelectionMove(300_000, 3);
    useEditorStore.getState().commitNoteEdit();

    const chart = useEditorStore.getState().bundle?.charts.minimal;
    expect(chart?.notes.find((note) => note.id === tapId)).toMatchObject({ timeUs: 400_000, laneStart: 2 });
    expect(chart?.events.find((event) => event.id === eventId)?.timeUs).toBe(500_000);
    expect(useEditorStore.getState().past).toHaveLength(historyLength + 1);
  });

  it("toggles visual lane state, still places notes while OFF, and moves lane events horizontally", () => {
    useEditorStore.getState().setTool("lane");
    const offId = useEditorStore.getState().addAt(100_000, 2)!;
    const onId = useEditorStore.getState().addAt(300_000, 2)!;
    let chart = useEditorStore.getState().bundle?.charts.minimal;
    expect(chart?.events.find((event) => event.id === offId)).toMatchObject({ lane: 2, enabled: false });
    expect(chart?.events.find((event) => event.id === onId)).toMatchObject({ lane: 2, enabled: true });

    useEditorStore.getState().setTool("tap");
    const tapId = useEditorStore.getState().addAt(200_000, 2);
    expect(tapId).toBeDefined();

    useEditorStore.getState().setSelection([tapId!, offId]);
    const historyLength = useEditorStore.getState().past.length;
    expect(useEditorStore.getState().beginNoteEdit("移动地面对象")).toBe(true);
    useEditorStore.getState().previewSelectionMove(0, 2);
    useEditorStore.getState().commitNoteEdit();
    chart = useEditorStore.getState().bundle?.charts.minimal;
    expect(chart?.notes.find((note) => note.id === tapId)).toMatchObject({ laneStart: 4 });
    expect(chart?.events.find((event) => event.id === offId)).toMatchObject({ lane: 4 });
    expect(useEditorStore.getState().past).toHaveLength(historyLength + 1);
  });

  it("clamps multiple lane events together and rejects horizontal movement when mixed with BPM", () => {
    useEditorStore.getState().setTool("lane");
    const leftId = useEditorStore.getState().addAt(100_000, 0)!;
    const rightId = useEditorStore.getState().addAt(200_000, 5)!;
    useEditorStore.getState().setSelection([leftId, rightId]);
    expect(useEditorStore.getState().beginNoteEdit("移动轨道显示事件")).toBe(true);
    useEditorStore.getState().previewSelectionMove(0, 3);
    useEditorStore.getState().commitNoteEdit();
    let chart = useEditorStore.getState().bundle?.charts.minimal;
    expect(chart?.events.find((event) => event.id === leftId)).toMatchObject({ lane: 0 });
    expect(chart?.events.find((event) => event.id === rightId)).toMatchObject({ lane: 5 });

    useEditorStore.getState().setTool("tempo");
    const tempoId = useEditorStore.getState().addAt(300_000, 0)!;
    useEditorStore.getState().setSelection([leftId, tempoId]);
    const historyLength = useEditorStore.getState().past.length;
    expect(useEditorStore.getState().beginNoteEdit("无效水平移动")).toBe(true);
    useEditorStore.getState().previewSelectionMove(0, 2);
    useEditorStore.getState().commitNoteEdit();
    chart = useEditorStore.getState().bundle?.charts.minimal;
    expect(chart?.events.find((event) => event.id === leftId)).toMatchObject({ lane: 0 });
    expect(useEditorStore.getState().past).toHaveLength(historyLength);
  });

  it("copies, cuts, and pastes notes and events with fresh focused IDs", () => {
    const tapId = useEditorStore.getState().addAt(100_000, 1)!;
    useEditorStore.getState().setTool("scroll");
    const eventId = useEditorStore.getState().addAt(300_000, 0)!;
    useEditorStore.getState().setSelection([tapId, eventId]);
    expect(useEditorStore.getState().copySelected()).toBe(true);
    setPlaybackPositionUs(1_000_000);
    expect(useEditorStore.getState().pasteClipboard()).toBe(true);

    let state = useEditorStore.getState();
    expect(state.selectedIds).toHaveLength(2);
    expect(state.selectedIds).not.toContain(tapId);
    expect(state.selectedIds).not.toContain(eventId);
    const chart = state.bundle?.charts.minimal;
    expect(chart?.notes.find((note) => state.selectedIds.includes(note.id))).toMatchObject({ timeUs: 1_000_000 });
    expect(chart?.events.find((event) => state.selectedIds.includes(event.id))?.timeUs).toBe(1_200_000);

    expect(state.cutSelected()).toBe(true);
    state = useEditorStore.getState();
    expect(state.selectedIds).toEqual([]);
    expect(state.bundle?.charts.minimal?.notes).toHaveLength(1);
    expect(state.bundle?.charts.minimal?.events).toHaveLength(1);
    state.undo();
    expect(useEditorStore.getState().bundle?.charts.minimal?.notes).toHaveLength(2);
  });

  it("allows placement when overlapping ground ranges are not identical", () => {
    useEditorStore.getState().execute("prepare assignable overlap", (draft) => {
      draft.charts.minimal!.notes.push(
        { id: "assign-hold23", type: "hold", timeUs: 0, durationUs: 500_000, laneStart: 2, laneSpan: 2 },
        { id: "assign-hold34", type: "hold", timeUs: 0, durationUs: 500_000, laneStart: 3, laneSpan: 2 },
      );
    });
    useEditorStore.getState().setTool("tap");
    expect(useEditorStore.getState().addAt(250_000, 3)).toBeDefined();
  });

  it("allows six simultaneous ground notes on distinct lanes", () => {
    const state = useEditorStore.getState();
    state.setTool("tap");
    const ids = Array.from({ length: 6 }, (_, lane) => state.addAt(100_000, lane));

    expect(ids).not.toContain(undefined);
    const chart = useEditorStore.getState().bundle!.charts.minimal!;
    expect(chart.notes.filter((note) => note.type === "tap")).toHaveLength(6);
    expect(validateChart(chart).filter((issue) => issue.code === "ground.overlap")).toEqual([]);
  });

  it("previews, commits, cancels, and undoes ground width edits", () => {
    const state = useEditorStore.getState();
    state.execute("prepare ground width edit", (draft) => {
      draft.charts.minimal!.notes.push({
        id: "ground-width",
        type: "hold",
        timeUs: 100_000,
        durationUs: 500_000,
        laneStart: 2,
        laneSpan: 2,
      });
    });
    state.setSelection(["ground-width"]);
    const historyBefore = useEditorStore.getState().past.length;
    expect(state.beginNoteEdit("resize ground width")).toBe(true);
    state.previewGroundResize("ground-width", "right", 4.6);
    let note = useEditorStore.getState().bundle!.charts.minimal!.notes.find((item) => item.id === "ground-width");
    expect(note).toMatchObject({ laneStart: 2, laneSpan: 3, type: "hold", durationUs: 500_000 });
    state.commitNoteEdit();
    expect(useEditorStore.getState().past).toHaveLength(historyBefore + 1);

    state.undo();
    note = useEditorStore.getState().bundle!.charts.minimal!.notes.find((item) => item.id === "ground-width");
    expect(note).toMatchObject({ laneStart: 2, laneSpan: 2 });
    state.redo();
    note = useEditorStore.getState().bundle!.charts.minimal!.notes.find((item) => item.id === "ground-width");
    expect(note).toMatchObject({ laneStart: 2, laneSpan: 3 });

    const historyBeforeCancel = useEditorStore.getState().past.length;
    expect(state.beginNoteEdit("cancel ground width")).toBe(true);
    state.previewGroundResize("ground-width", "left", 4);
    state.cancelNoteEdit();
    note = useEditorStore.getState().bundle!.charts.minimal!.notes.find((item) => item.id === "ground-width");
    expect(note).toMatchObject({ laneStart: 2, laneSpan: 3 });
    expect(useEditorStore.getState().past).toHaveLength(historyBeforeCancel);
  });

  it.each([
    ["tap", "right", 4, 3],
    ["hold", "left", 1, 2],
  ] as const)("restores the %s snapshot when the %s edge is dragged back", (tool, edge, wider, original) => {
    const state = useEditorStore.getState();
    state.setTool(tool);
    const id = state.addAt(100_000, 2)!;
    state.addAt(1_000_000, 3);
    state.undo();
    state.setSelection([id]);
    state.markSaved();
    const before = useEditorStore.getState();
    expect(state.beginNoteEdit("resize ground width")).toBe(true);
    state.previewGroundResize(id, edge, wider);
    expect(useEditorStore.getState().bundle!.charts.minimal!.notes[0]).toMatchObject({ laneSpan: 2 });
    state.previewGroundResize(id, edge, original);
    expect(useEditorStore.getState().bundle).toBe(before.bundle);
    state.commitNoteEdit();
    const after = useEditorStore.getState();
    expect(after.bundle).toBe(before.bundle);
    expect(after.past).toBe(before.past);
    expect(after.future).toBe(before.future);
    expect(after.dirty).toBe(false);
    expect(after.noteEditGesture).toBeUndefined();
  });

  it("keeps the last legal ground width when a resize introduces a new conflict", () => {
    const state = useEditorStore.getState();
    state.execute("prepare ground width conflict", (draft) => {
      draft.charts.minimal!.notes.push(
        { id: "resize-wide", type: "hold", timeUs: 100_000, durationUs: 500_000, laneStart: 2, laneSpan: 2 },
        { id: "resize-tap", type: "tap", timeUs: 200_000, laneStart: 3, laneSpan: 1 },
      );
    });
    state.setSelection(["resize-wide"]);
    expect(validateChart(useEditorStore.getState().bundle!.charts.minimal!)
      .filter((issue) => issue.code === "ground.overlap")).toEqual([]);
    expect(state.beginNoteEdit("reject conflicting ground width")).toBe(true);
    state.previewGroundResize("resize-wide", "left", 3);
    const note = useEditorStore.getState().bundle!.charts.minimal!.notes.find((item) => item.id === "resize-wide");
    expect(note).toMatchObject({ laneStart: 2, laneSpan: 2 });
    state.cancelNoteEdit();
  });

  it("rejects ground overlap but permits Hold-end placement and overlapping Flicks", () => {
    useEditorStore.getState().execute("设置 BPM", (draft) => {
      draft.charts.minimal!.baseTiming.bpmMicro = 120_000_000;
    });
    useEditorStore.getState().setTool("hold");
    const holdId = useEditorStore.getState().addAt(0, 2)!;
    useEditorStore.getState().setTool("tap");
    expect(useEditorStore.getState().addAt(250_000, 2)).toBeUndefined();
    expect(useEditorStore.getState().selectedIds).toEqual([holdId]);
    expect(useEditorStore.getState().addAt(500_000, 2)).toBeDefined();

    useEditorStore.getState().setTool("flick-left");
    expect(useEditorStore.getState().addAt(750_000, 0.5)).toBeDefined();
    expect(useEditorStore.getState().addAt(750_000, 0.5)).toBeDefined();
  });

  it("keeps imported-style ground conflicts and reports each object", () => {
    useEditorStore.getState().execute("载入冲突夹具", (draft) => {
      draft.charts.minimal!.notes.push(
        { id: "legacy-hold", type: "hold", timeUs: 0, durationUs: 500_000, laneStart: 2, laneSpan: 1 },
        { id: "legacy-tap", type: "tap", timeUs: 250_000, laneStart: 2, laneSpan: 1 },
      );
    });
    const chart = useEditorStore.getState().bundle?.charts.minimal;
    expect(chart).toBeDefined();
    const overlapIds = validateChart(chart!).filter((issue) => issue.code === "ground.overlap")
      .map((issue) => issue.objectId);
    expect(overlapIds).toEqual(["legacy-hold", "legacy-tap"]);
  });

  it("applies the batch ground lane rule to single-note Inspector edits", () => {
    useEditorStore.getState().execute("prepare single ground lane edits", (draft) => {
      draft.charts.minimal!.notes.push(
        { id: "single-side", type: "tap", timeUs: 100_000, laneStart: 0, laneSpan: 1 },
        { id: "single-wide", type: "hold", timeUs: 200_000, durationUs: 100_000, laneStart: 2, laneSpan: 2 },
        { id: "single-imported", type: "tap", timeUs: 300_000, laneStart: 0, laneSpan: 2 },
      );
    });
    const noteById = (id: string) => useEditorStore.getState().bundle!.charts.minimal!.notes
      .find((note) => note.id === id);
    const setLanes = (id: string, laneStart: number, laneSpan: number) => {
      useEditorStore.getState().updateNote(id, (target) => {
        if (target.type !== "tap" && target.type !== "hold") return;
        target.laneStart = laneStart;
        target.laneSpan = laneSpan;
      });
    };
    const historyBefore = useEditorStore.getState().past.length;

    for (const [id, laneStart, laneSpan] of [
      ["single-side", 0, 2],
      ["single-wide", 4, 2],
      ["single-wide", 2, 4],
    ] as const) {
      useEditorStore.getState().setStatusMessage("");
      setLanes(id, laneStart, laneSpan);
      expect(useEditorStore.getState().statusMessage).toBe("轨道或跨度超出地面按键范围，未修改");
    }
    expect(noteById("single-side")).toMatchObject({ laneStart: 0, laneSpan: 1 });
    expect(noteById("single-wide")).toMatchObject({ laneStart: 2, laneSpan: 2 });
    expect(useEditorStore.getState().past).toHaveLength(historyBefore);

    setLanes("single-wide", 3, 2);
    expect(noteById("single-wide")).toMatchObject({ laneStart: 3, laneSpan: 2 });
    expect(useEditorStore.getState().past).toHaveLength(historyBefore + 1);

    useEditorStore.getState().updateNote("single-imported", (target) => {
      if (target.type === "tap") target.timeUs = 350_000;
    });
    expect(noteById("single-imported")).toMatchObject({ timeUs: 350_000, laneStart: 0, laneSpan: 2 });
    setLanes("single-imported", 0, 3);
    expect(noteById("single-imported")).toMatchObject({ laneStart: 0, laneSpan: 2 });
    setLanes("single-imported", 0, 1);
    expect(noteById("single-imported")).toMatchObject({ laneStart: 0, laneSpan: 1 });

    useEditorStore.getState().setSelection(["single-side", "single-wide"]);
    useEditorStore.getState().setStatusMessage("");
    expect(useEditorStore.getState().applySelectionInspectorUpdate({ kind: "ground-shape", laneSpan: 2 })).toBe(false);
    expect(useEditorStore.getState().statusMessage).toBe("轨道或跨度超出地面按键范围，未修改");
  });

  it("mirrors only all-note selections and rejects a mirrored ground collision", () => {
    const leftId = useEditorStore.getState().addAt(100_000, 1)!;
    useEditorStore.getState().setTool("tap");
    const blockingId = useEditorStore.getState().addAt(100_000, 4)!;
    useEditorStore.getState().setSelection([leftId]);
    expect(useEditorStore.getState().mirrorSelected()).toBe(false);
    expect(useEditorStore.getState().bundle?.charts.minimal?.notes.find((note) => note.id === leftId))
      .toMatchObject({ laneStart: 1 });

    useEditorStore.getState().setTool("tempo");
    const eventId = useEditorStore.getState().addAt(300_000, 0)!;
    useEditorStore.getState().setSelection([blockingId, eventId]);
    expect(useEditorStore.getState().mirrorSelected()).toBe(false);
  });

  it("atomically rejects commands and gesture commits outside safe integer persistence", () => {
    const state = useEditorStore.getState();
    state.markSaved();
    const before = state.bundle;
    expect(state.execute("写入不安全时间", (draft) => {
      draft.charts.minimal!.notes.push({
        id: "unsafe",
        type: "tap",
        timeUs: Number.MAX_SAFE_INTEGER + 1,
        laneStart: 2,
        laneSpan: 1,
      });
    })).toBe(false);
    expect(useEditorStore.getState().bundle).toBe(before);
    expect(useEditorStore.getState().dirty).toBe(false);

    expect(state.execute("加入边界按键", (draft) => {
      draft.charts.minimal!.notes.push({
        id: "edge",
        type: "tap",
        timeUs: Number.MAX_SAFE_INTEGER - 10,
        laneStart: 2,
        laneSpan: 1,
      });
    })).toBe(true);
    useEditorStore.getState().setSelection(["edge"]);
    const validBundle = useEditorStore.getState().bundle;
    expect(useEditorStore.getState().beginNoteEdit("溢出移动")).toBe(true);
    useEditorStore.getState().previewSelectionMove(100, 0);
    useEditorStore.getState().commitNoteEdit();
    expect(useEditorStore.getState().bundle).toBe(validBundle);
    expect(useEditorStore.getState().noteEditGesture).toBeUndefined();
  });

  it("blocks history mutations while playing or editing without clearing selection", () => {
    const id = useEditorStore.getState().addAt(250_000, 2)!;
    const withNote = useEditorStore.getState().bundle;
    useEditorStore.getState().setPlaying(true);
    expect(useEditorStore.getState().execute("播放中修改", (draft) => {
      draft.manifest.metadata.title = "must not change";
    })).toBe(false);
    useEditorStore.getState().undo();
    useEditorStore.getState().deleteSelected();
    expect(useEditorStore.getState().bundle).toBe(withNote);
    expect(useEditorStore.getState().selectedIds).toEqual([id]);
    expect(useEditorStore.getState().beginNoteEdit("播放中手势")).toBe(false);

    useEditorStore.getState().setPlaying(false);
    expect(useEditorStore.getState().beginNoteEdit("进行中手势")).toBe(true);
    useEditorStore.getState().undo();
    useEditorStore.getState().deleteSelected();
    expect(useEditorStore.getState().selectedIds).toEqual([id]);
    expect(useEditorStore.getState().noteEditGesture).toBeDefined();
    useEditorStore.getState().cancelNoteEdit();
  });

  it("restores autosave data as dirty and without a trusted disk path", () => {
    const autosave = createEmptyProject("ultimate", "10", "Recovered");
    useEditorStore.getState().markSaved("D:\\charts\\old");
    useEditorStore.getState().restoreAutosave(autosave);

    expect(useEditorStore.getState()).toMatchObject({
      bundle: autosave,
      activeDifficulty: "ultimate",
      dirty: true,
      projectPath: undefined,
      statusMessage: "已恢复自动保存数据；请正式保存工程",
    });
  });
});
