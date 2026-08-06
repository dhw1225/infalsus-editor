import { beforeEach, describe, expect, it } from "vitest";
import { useEditorStore } from "../src/store/editorStore";

describe("command history", () => {
  beforeEach(() => {
    useEditorStore.getState().createProject("minimal", "");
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

    useEditorStore.getState().createProject("forbidden", "12");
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
});
