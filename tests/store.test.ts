import { beforeEach, describe, expect, it } from "vitest";
import { useEditorStore } from "../src/store/editorStore";

describe("command history", () => {
  beforeEach(() => {
    useEditorStore.getState().newProject();
    useEditorStore.getState().setTool("tap");
  });

  it("undoes and redoes note placement through Immer patches", () => {
    const store = useEditorStore.getState();
    store.addAt(500_000, 2);
    expect(useEditorStore.getState().bundle.charts.minimal.notes).toHaveLength(1);

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().bundle.charts.minimal.notes).toHaveLength(0);

    useEditorStore.getState().redo();
    expect(useEditorStore.getState().bundle.charts.minimal.notes).toHaveLength(1);
  });

  it("marks command changes dirty while retaining a stable selection", () => {
    const id = useEditorStore.getState().addAt(250_000, 3);
    expect(useEditorStore.getState().dirty).toBe(true);
    expect(useEditorStore.getState().selectedIds).toEqual([id]);
  });
});
