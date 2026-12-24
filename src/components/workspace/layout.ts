import type { LayoutPreferences } from "../../persistence/appDataRepository";

export const INSPECTOR_DRAWER_WIDTH = 1120;
export const TOOL_DRAWER_WIDTH = 980;

export function clampPanelSize(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, Math.round(value)));
}

export function workspaceLayout(width: number, height: number, preferences: LayoutPreferences) {
  const inspectorDrawer = width <= INSPECTOR_DRAWER_WIDTH;
  const toolsDrawer = width <= TOOL_DRAWER_WIDTH;
  const minWidth = 280;
  const maxWidth = Math.max(minWidth, Math.min(480, width - (inspectorDrawer ? 80 : 712)));
  const defaultWidth = inspectorDrawer ? 332 : width >= 1640 ? 328 : 300;
  const minHeight = 124;
  const maxHeight = Math.max(minHeight, Math.min(512, Math.floor((height - 116) * .48)));
  const defaultHeight = height < 700 ? 124 : height < 800 ? 134 : 152;
  return {
    inspectorDrawer, toolsDrawer,
    inspector: {
      min: minWidth,
      max: maxWidth,
      size: clampPanelSize(preferences.inspectorWidth ?? defaultWidth, minWidth, maxWidth),
    },
    timeline: {
      min: minHeight,
      max: maxHeight,
      size: clampPanelSize(preferences.timelineHeight ?? defaultHeight, minHeight, maxHeight),
    },
  };
}
