import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { LayoutPreferences } from "../../persistence/appDataRepository";
import { useEditorStore } from "../../store/editorStore";
import { workspaceLayout } from "./layout";

export type WorkspaceMode = "edit" | "focus";
type Drawer = "tools" | "inspector";
type PanelSizes = Omit<LayoutPreferences, "timelineCollapsed">;

function windowSize() {
  return { width: window.innerWidth, height: window.innerHeight };
}

export function useWorkspaceController() {
  const [size, setSize] = useState(windowSize);
  const [preferences, setPreferences] = useState<PanelSizes>({});
  const [mode, setMode] = useState<WorkspaceMode>("edit");
  const [announcement, announce] = useState("");
  const [drawer, setDrawer] = useState<Drawer>();
  const returnFocus = useRef<HTMLElement | null>(null);
  const timelineCollapsed = useEditorStore((state) => state.timelineCollapsed);
  const showTiming = useEditorStore((state) => state.timingToolsExpanded);
  const layout = workspaceLayout(size.width, size.height, preferences);
  const inspectorOpen = mode === "edit" && (layout.inspectorDrawer
    ? drawer === "inspector"
    : !preferences.inspectorCollapsed);

  useEffect(() => {
    const update = () => setSize(windowSize());
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  useEffect(() => {
    if ((drawer === "inspector" && !layout.inspectorDrawer) || (drawer === "tools" && !layout.toolsDrawer)) {
      setDrawer(undefined);
    }
  }, [drawer, layout.inspectorDrawer, layout.toolsDrawer]);

  const resetSession = useCallback(() => {
    setDrawer(undefined);
    setMode("edit");
    announce("");
  }, []);
  const loadLayout = useCallback(({ timelineCollapsed, ...layout }: LayoutPreferences) => {
    setPreferences(layout);
    useEditorStore.getState().setTimelineCollapsed(timelineCollapsed ?? false);
  }, []);
  const resetLayout = () => {
    loadLayout({});
    useEditorStore.getState().setTimingToolsExpanded(false);
    setDrawer(undefined);
    useEditorStore.getState().setStatusMessage("已恢复默认布局");
  };
  const toggleMode = useCallback(() => {
    setDrawer(undefined);
    setMode(mode === "edit" ? "focus" : "edit");
    announce(mode === "edit" ? "已进入沉浸模式，仍可编辑" : "已返回编辑模式");
  }, [mode]);

  const openDrawer = (panel: Drawer) => {
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setDrawer(panel);
  };
  const closeDrawer = useCallback(() => {
    setDrawer(undefined);
    const trigger = returnFocus.current;
    requestAnimationFrame(() => trigger?.focus({ preventScroll: true }));
  }, []);
  const toggleInspector = () => {
    if (layout.inspectorDrawer) {
      if (drawer === "inspector") closeDrawer();
      else openDrawer("inspector");
    } else {
      setPreferences((previous) => ({ ...previous, inspectorCollapsed: !previous.inspectorCollapsed }));
    }
  };
  const activatePanel = (timing: boolean) => {
    if (!inspectorOpen) toggleInspector();
    useEditorStore.getState().setTimingToolsExpanded(timing);
  };

  return {
    mode, announcement, drawer, layout, preferences,
    inspectorOpen, showTiming, timelineCollapsed,
    loadLayout, resetLayout, resetSession, toggleMode, toggleInspector, openDrawer, closeDrawer, activatePanel,
    resizePanel: (panel: "inspectorWidth" | "timelineHeight", value?: number) => {
      setPreferences((previous) => ({ ...previous, [panel]: value }));
    },
  };
}

export type WorkspaceController = ReturnType<typeof useWorkspaceController>;
export const WorkspaceContext = createContext<WorkspaceController | null>(null);

export function useWorkspace() {
  const workspace = useContext(WorkspaceContext);
  if (!workspace) throw new Error("Workspace controls must be mounted inside EditorWorkspace.");
  return workspace;
}
