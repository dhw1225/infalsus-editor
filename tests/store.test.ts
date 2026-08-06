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
});
