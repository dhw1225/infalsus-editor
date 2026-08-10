import { enablePatches } from "immer";
import { create } from "zustand";
import type { ChartV1 } from "../core";
import { createDocumentSlice } from "./documentSlice";
import { createHistorySlice } from "./historySlice";
import { createPlaybackSessionSlice } from "./playbackSessionSlice";
import { createSelectionSlice } from "./selectionSlice";
import type { EditorState } from "./editorState";

enablePatches();

export type {
  EditorAlert,
  EditorState,
  SelectionInspectorUpdate,
} from "./editorState";

export const useEditorStore = create<EditorState>((...args) => ({
  ...createHistorySlice(...args),
  ...createDocumentSlice(...args),
  ...createSelectionSlice(...args),
  ...createPlaybackSessionSlice(...args),
}));

export function activeChart(
  state: Pick<EditorState, "bundle" | "activeDifficulty">,
): ChartV1 | undefined {
  return state.activeDifficulty ? state.bundle?.charts[state.activeDifficulty] : undefined;
}
