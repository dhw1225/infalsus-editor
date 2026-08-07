import { beforeEach, describe, expect, it } from "vitest";
import { validateChart } from "../src/core";
import { useEditorStore } from "../src/store/editorStore";

describe("command history", () => {
  beforeEach(() => {
    useEditorStore.getState().createProject("minimal", "", "Store Test");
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

  it("keeps normalized track speed as a session-only preference", () => {
    useEditorStore.getState().setTrackSpeed(7.26);
    expect(useEditorStore.getState().trackSpeed).toBe(7.3);

    useEditorStore.getState().createProject("forbidden", "12", "Difficulty Test");
    expect(useEditorStore.getState().trackSpeed).toBe(7.3);
    expect(useEditorStore.getState().bundle?.charts.forbidden).not.toHaveProperty("trackSpeed");

    useEditorStore.getState().setTrackSpeed(-1);
    expect(useEditorStore.getState().trackSpeed).toBe(0.5);
  });

  it("creates Hold and Field durations as one BPM-aware quarter note", () => {
    useEditorStore.getState().execute("设置 BPM", (draft) => {
      draft.charts.minimal!.baseTiming.bpmMicro = 120_000_000;
    });

    useEditorStore.getState().setTool("hold");
    useEditorStore.getState().addAt(0, 2);
    const hold = useEditorStore.getState().bundle?.charts.minimal?.notes[0];
    expect(hold?.type).toBe("hold");
    if (hold?.type === "hold") expect(hold.durationUs).toBe(500_000);

    useEditorStore.getState().setTool("field");
    useEditorStore.getState().addAt(0, 0.5);
    const field = useEditorStore.getState().bundle?.charts.minimal?.notes[1];
    expect(field?.type).toBe("field");
    if (field?.type === "field") {
      expect(field.segments[0].endUs - field.segments[0].startUs).toBe(500_000);
    }
  });

  it("keeps Field segment durations and geometry independent while shifting the time chain", () => {
    useEditorStore.getState().execute("设置 BPM", (draft) => {
      draft.charts.minimal!.baseTiming.bpmMicro = 120_000_000;
    });
    useEditorStore.getState().setTool("field");
    const noteId = useEditorStore.getState().addAt(0, 0.5)!;
    useEditorStore.getState().appendFieldSegment(noteId);

    let field = useEditorStore.getState().bundle?.charts.minimal?.notes[0];
    expect(field?.type).toBe("field");
    if (field?.type !== "field") return;
    const [firstId, secondId] = field.segments.map((segment) => segment.id);

    useEditorStore.getState().setFieldSegmentDuration(noteId, firstId, 1_000_000);
    field = useEditorStore.getState().bundle?.charts.minimal?.notes[0];
    if (field?.type !== "field") return;
    expect(field.segments.map(({ startUs, endUs }) => [startUs, endUs])).toEqual([
      [0, 1_000_000],
      [1_000_000, 1_500_000],
    ]);

    useEditorStore.getState().updateNote(noteId, (note) => {
      if (note.type !== "field") return;
      note.segments[1].start.center = { numerator: 3, denominator: 4 };
      note.segments[1].start.width = { numerator: 1, denominator: 10 };
    });
    field = useEditorStore.getState().bundle?.charts.minimal?.notes[0];
    if (field?.type !== "field") return;
    expect(field.segments[0].end.center).toEqual({ numerator: 1, denominator: 2 });
    expect(field.segments[0].end.width).toEqual({ numerator: 1, denominator: 4 });
    expect(field.segments[1].start.center).toEqual({ numerator: 3, denominator: 4 });
    expect(field.segments[1].start.width).toEqual({ numerator: 1, denominator: 10 });

    useEditorStore.getState().moveFieldStart(noteId, 250_000);
    field = useEditorStore.getState().bundle?.charts.minimal?.notes[0];
    if (field?.type !== "field") return;
    expect(field.segments.map(({ startUs, endUs }) => [startUs, endUs])).toEqual([
      [250_000, 1_250_000],
      [1_250_000, 1_750_000],
    ]);

    useEditorStore.getState().removeFieldSegment(noteId, firstId);
    field = useEditorStore.getState().bundle?.charts.minimal?.notes[0];
    if (field?.type !== "field") return;
    expect(field.segments).toHaveLength(1);
    expect(field.segments[0].id).toBe(secondId);
    expect([field.segments[0].startUs, field.segments[0].endUs]).toEqual([250_000, 750_000]);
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

  it("moves an entire Field while preserving durations and resizes only one endpoint", () => {
    useEditorStore.getState().setTool("field");
    const noteId = useEditorStore.getState().addAt(0, 0.5)!;
    const segmentId = useEditorStore.getState().appendFieldSegment(noteId)!;
    expect(useEditorStore.getState().beginNoteEdit("移动 Field")).toBe(true);
    useEditorStore.getState().previewNoteMove(noteId, 250_000, 0.4);
    useEditorStore.getState().commitNoteEdit();

    let field = useEditorStore.getState().bundle?.charts.minimal?.notes[0];
    if (field?.type !== "field") throw new Error("Expected Field");
    const durations = field.segments.map((segment) => segment.endUs - segment.startUs);
    expect(durations[0]).toBeGreaterThan(0);
    expect(durations[1]).toBe(durations[0]);
    expect(field.segments[0].startUs).toBe(250_000);
    expect(field.segments[1].startUs).toBe(250_000 + durations[0]);
    expect(field.segments[0].start.center).toEqual({ numerator: 7, denominator: 8 });

    const unchanged = structuredClone(field.segments[0].end);
    expect(useEditorStore.getState().beginNoteEdit("调整 Field 宽度")).toBe(true);
    useEditorStore.getState().previewSkyResize(noteId, "left", 0.25, segmentId, "start");
    useEditorStore.getState().commitNoteEdit();
    field = useEditorStore.getState().bundle?.charts.minimal?.notes[0];
    if (field?.type !== "field") throw new Error("Expected Field");
    expect(field.segments[0].end).toEqual(unchanged);
    expect(field.segments[1].start.center).not.toEqual(field.segments[0].end.center);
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

  it("copies, cuts, and pastes notes and events with fresh focused IDs", () => {
    const tapId = useEditorStore.getState().addAt(100_000, 1)!;
    useEditorStore.getState().setTool("scroll");
    const eventId = useEditorStore.getState().addAt(300_000, 0)!;
    useEditorStore.getState().setSelection([tapId, eventId]);
    expect(useEditorStore.getState().copySelected()).toBe(true);
    useEditorStore.getState().setCurrentTimeUs(1_000_000);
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
});
