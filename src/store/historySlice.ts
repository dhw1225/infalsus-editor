import { applyPatches, produceWithPatches } from "immer";
import { projectBundleSchema } from "../core";
import { validActiveDifficulty } from "./editorStoreHelpers";
import type { EditorSlice, HistorySlice } from "./editorState";

export const createHistorySlice: EditorSlice<HistorySlice> = (set) => ({
  past: [],
  future: [],
  dirty: false,
  execute: (label, recipe, nextActiveDifficulty) => {
    let applied = false;
    set((state) => {
      if (!state.bundle || state.playing || state.noteEditGesture) return state;
      const [candidate, patches, inversePatches] = produceWithPatches(state.bundle, recipe);
      if (patches.length === 0) return state;
      if (!projectBundleSchema.safeParse(candidate).success) {
        return { statusMessage: "修改会破坏工程的持久化结构，已拒绝" };
      }
      const [bundle, metadataPatches, metadataInversePatches] = produceWithPatches(candidate, (draft) => {
        draft.manifest.metadata.updatedAt = new Date().toISOString();
      });
      const activeDifficultyAfter = validActiveDifficulty(bundle, nextActiveDifficulty ?? state.activeDifficulty);
      applied = true;
      return {
        bundle,
        activeDifficulty: activeDifficultyAfter,
        past: [...state.past, {
          label,
          patches: [...patches, ...metadataPatches],
          inversePatches: [...metadataInversePatches, ...inversePatches],
          activeDifficultyBefore: state.activeDifficulty,
          activeDifficultyAfter,
        }].slice(-200),
        future: [],
        dirty: true,
        statusMessage: label,
      };
    });
    return applied;
  },

  undo: () => set((state) => {
    if (state.playing || state.noteEditGesture) return state;
    const entry = state.past.at(-1);
    if (!entry || !state.bundle) return state;
    const bundle = applyPatches(state.bundle, entry.inversePatches);
    return {
      bundle,
      activeDifficulty: validActiveDifficulty(bundle, entry.activeDifficultyBefore),
      selectedIds: [],
      timeRangeStartUs: undefined,
      timeRangeEndUs: undefined,
      timeRangePhase: "start",
      activeSkyAreaSegmentId: undefined,
      past: state.past.slice(0, -1),
      future: [entry, ...state.future],
      dirty: true,
      statusMessage: `撤销：${entry.label}`,
    };
  }),

  redo: () => set((state) => {
    if (state.playing || state.noteEditGesture) return state;
    const entry = state.future[0];
    if (!entry || !state.bundle) return state;
    const bundle = applyPatches(state.bundle, entry.patches);
    return {
      bundle,
      activeDifficulty: validActiveDifficulty(bundle, entry.activeDifficultyAfter),
      selectedIds: [],
      timeRangeStartUs: undefined,
      timeRangeEndUs: undefined,
      timeRangePhase: "start",
      activeSkyAreaSegmentId: undefined,
      past: [...state.past, entry],
      future: state.future.slice(1),
      dirty: true,
      statusMessage: `重做：${entry.label}`,
    };
  }),

});
