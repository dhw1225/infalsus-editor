import { useEffect } from "react";
import { useEditorStore } from "../../store/editorStore";
import { editorShortcutsBlocked } from "../../ui/focus";
import { TOOL_GROUPS } from "../ToolPalette";

const tools = TOOL_GROUPS.flatMap((group) => group.items);

// Only mounted while the regular or immersive editing workspace owns input.
export function useEditorShortcuts(onSave: () => void, togglePlayback: () => void, toggleMode: () => void, playtest: () => void) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (editorShortcutsBlocked(event)) return;
      const target = event.target as HTMLElement | null;
      const editingText = target?.matches("input, textarea, select, [contenteditable=true]");
      const key = event.key.toLowerCase();
      const store = useEditorStore.getState();
      if (event.key === "F9" && !event.ctrlKey && !event.altKey && !event.metaKey) {
        event.preventDefault();
        if (event.repeat) return;
        if (editingText) target?.blur();
        if (!useEditorStore.getState().alert) playtest();
      } else if (event.key === "F10") {
        event.preventDefault();
        if (!event.repeat) toggleMode();
      } else if (event.ctrlKey && key === "s") {
        event.preventDefault();
        // Match clicking Save. Single fields submit on blur, while batch
        // fields still require their own explicit Apply action.
        if (target instanceof HTMLInputElement && (target.type === "text" || target.type === "number")) {
          target.blur();
          if (useEditorStore.getState().alert) return;
          target.focus({ preventScroll: true });
        }
        void onSave();
      } else if (editingText) {
        return;
      } else if (event.ctrlKey && key === "c") {
        event.preventDefault();
        store.copySelected();
      } else if (event.ctrlKey && key === "x") {
        event.preventDefault();
        store.cutSelected();
      } else if (event.ctrlKey && key === "v") {
        event.preventDefault();
        store.pasteClipboard();
      } else if (event.ctrlKey && key === "z") {
        event.preventDefault();
        event.shiftKey ? store.redo() : store.undo();
      } else if (event.ctrlKey && key === "y") {
        event.preventDefault();
        store.redo();
      } else if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        store.deleteSelected();
      } else if (event.code === "Space") {
        event.preventDefault();
        if (!event.repeat && !document.querySelector(".timeline-surface:hover")) togglePlayback();
      } else if (!event.ctrlKey && !event.metaKey && !event.altKey) {
        const tool = tools.find((item) => item.shortcut.toLowerCase() === key);
        if (tool) store.setTool(tool.tool);
        if (key === "m") store.mirrorSelected();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onSave, togglePlayback, toggleMode, playtest]);
}
