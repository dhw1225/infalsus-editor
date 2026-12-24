import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { WaveformData } from "../../audio/waveform";
import { validateChart, type ChartV1 } from "../../core";
import { ProfileBoundary } from "../../performance/performanceProbe";
import { Button } from "../../ui/Button";
import { useFocusTrap } from "../../ui/focus";
import { Inspector } from "../Inspector";
import { PerspectiveEditor } from "../PerspectiveEditor";
import { TimelineScrubber } from "../TimelineScrubber";
import { Toolbar, type ToolbarProps } from "../Toolbar";
import { ToolPalette } from "../ToolPalette";
import { ResizeHandle } from "./ResizeHandle";
import { StatusBar } from "./StatusBar";
import { useEditorShortcuts } from "./useEditorShortcuts";
import { WorkspaceContext, type WorkspaceController } from "./useWorkspace";

interface EditorWorkspaceProps {
  workspace: WorkspaceController;
  toolbar: ToolbarProps;
  chart: ChartV1;
  audio: { waveform: WaveformData; durationUs: number; transientTimesUs: Float64Array };
  onScrubStart: () => void;
}

export function EditorWorkspace({ workspace, toolbar, chart, audio, onScrubStart }: EditorWorkspaceProps) {
  const { mode, drawer, closeDrawer, layout, inspectorOpen, showTiming, activatePanel } = workspace;
  const tools = useRef<HTMLDivElement>(null);
  const inspector = useRef<HTMLDivElement>(null);
  const [timingHost, setTimingHost] = useState<HTMLDivElement | null>(null);
  const issues = useMemo(() => validateChart(chart), [chart]);
  const collapsed = workspace.timelineCollapsed || mode === "focus";
  const toolsVisible = mode === "edit" && (!layout.toolsDrawer || drawer === "tools");
  useEditorShortcuts(toolbar.onSave, toolbar.onTogglePlayback, workspace.toggleMode, toolbar.onPlaytest);
  useFocusTrap(tools, drawer === "tools");
  useFocusTrap(inspector, drawer === "inspector");
  useLayoutEffect(() => {
    if (!drawer) return;
    const panel = drawer === "tools" ? tools.current : inspector.current;
    panel?.focus({ preventScroll: true });
  }, [drawer]);

  return (
    <WorkspaceContext value={workspace}>
      <div
        className={`app-shell workspace-mode-${mode}`}
        data-workspace-mode={mode}
        style={{
          "--inspector-width": `${layout.inspector.size}px`,
          "--timeline-height": `${layout.timeline.size}px`,
        } as CSSProperties}
      >
        <Toolbar {...toolbar} />
        <main
          className="workspace"
          data-tools={layout.toolsDrawer ? "drawer" : toolsVisible ? "docked" : "off"}
          data-inspector={layout.inspectorDrawer ? "drawer" : inspectorOpen ? "docked" : "off"}
          data-canvas-interaction={drawer ? "blocked" : "active"}
          data-timeline-collapsed={collapsed}
          data-timing-tools-expanded={showTiming}
          onKeyDown={(event) => {
            if (drawer && event.key === "Escape" && !event.defaultPrevented) {
              event.stopPropagation();
              closeDrawer();
            }
          }}
        >
          {drawer && <div className="workspace-drawer-backdrop" onPointerDown={closeDrawer} />}
          <div
            ref={tools}
            id="workspace-tools-panel"
            className="workspace-panel workspace-tools-panel"
            hidden={!toolsVisible}
            inert={drawer === "inspector"}
            role={drawer === "tools" ? "dialog" : "region"}
            aria-modal={drawer === "tools" || undefined}
            aria-label="制谱工具"
            tabIndex={-1}
          >
            {drawer === "tools" && (
              <div className="dock-heading">
                <strong>制谱工具</strong>
                <Button icon="close" aria-label="关闭工具" variant="quiet" onClick={closeDrawer} />
              </div>
            )}
            <ToolPalette onChoose={drawer === "tools" ? closeDrawer : undefined} />
          </div>
          <section
            id="chart-editor-panel"
            role="tabpanel"
            aria-labelledby={`difficulty-tab-${chart.difficulty}`}
            className={`editor-center ${collapsed ? "timeline-collapsed" : "timeline-expanded"} ${showTiming ? "timing-open" : "timing-closed"}`}
            inert={!!drawer}
          >
            <ProfileBoundary id="perspective-editor">
              <PerspectiveEditor chart={chart} onSelectionIntent={onScrubStart} onSeek={toolbar.onSeek} />
            </ProfileBoundary>
            <div className="timeline-dock">
              {!collapsed && <ResizeHandle panel="timeline" />}
              <TimelineScrubber
                chart={chart}
                waveform={audio.waveform}
                transientTimesUs={audio.transientTimesUs}
                durationUs={audio.durationUs}
                onScrubStart={onScrubStart}
                onSeek={toolbar.onSeek}
                timingHost={timingHost}
              />
            </div>
          </section>
          <div
            ref={inspector}
            id="workspace-inspector-panel"
            className="workspace-panel workspace-inspector-panel"
            hidden={!inspectorOpen}
            inert={drawer === "tools"}
            role={drawer === "inspector" ? "dialog" : "region"}
            aria-modal={drawer === "inspector" || undefined}
            aria-label="属性检查器"
            tabIndex={-1}
          >
            {inspectorOpen && <ResizeHandle panel="inspector" />}
            <div className="dock-heading">
              <div className="dock-tabs" role="group" aria-label="检查器页面">
                <Button icon="controls" variant="quiet" aria-pressed={!showTiming} onClick={() => activatePanel(false)}>属性</Button>
                <Button icon="timing" variant="quiet" aria-pressed={showTiming} onClick={() => activatePanel(true)}>定时</Button>
              </div>
              <Button
                icon={layout.inspectorDrawer ? "close" : "collapse"}
                aria-label="收起检查器"
                variant="quiet"
                tip="收起检查器"
                onClick={workspace.toggleInspector}
              />
            </div>
            <div hidden={showTiming} className="inspector-page">
              <ProfileBoundary id="inspector">
                <Inspector chart={chart} issues={issues} />
              </ProfileBoundary>
            </div>
            <div hidden={!showTiming} className="timing-page" ref={setTimingHost} />
          </div>
        </main>
        <StatusBar chart={chart} issues={issues} />
        <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">{workspace.announcement}</span>
      </div>
    </WorkspaceContext>
  );
}
