import { useEffect, useRef, useState } from "react";
import { ProfileBoundary } from "../performance/performanceProbe";
import { Button } from "../ui/Button";
import { Popover } from "../ui/Popover";
import type { ProjectActions } from "./ProjectFiles";
import { DifficultyTabs, EditingControls, type DifficultyActions } from "./toolbar/EditingControls";
import { ProjectControls, ProjectResources, type ResourceProps } from "./toolbar/ProjectControls";
import { SoundLevels, StudioSettings } from "./toolbar/StudioSettings";
import { Transport, type TransportProps } from "./toolbar/Transport";
import { useWorkspace } from "./workspace/useWorkspace";

export { CurrentTimeField } from "./toolbar/Transport";

export interface ToolbarProps extends TransportProps, DifficultyActions {
  project: ProjectActions;
  resources: ResourceProps;
  onSave: () => void;
  onAbout: () => void;
  onPlaytest: () => void;
}

export function Toolbar({ project, resources, onSave, onAddDifficulty, onRemoveDifficulty, onAbout, onPlaytest, ...transport }: ToolbarProps) {
  const toolbarRef = useRef<HTMLElement>(null);
  const [settings, setSettings] = useState(false);
  const { mode, drawer, layout, openDrawer, toggleMode } = useWorkspace();

  useEffect(() => {
    toolbarRef.current?.focus({ preventScroll: true });
  }, []);

  return (
    <>
      <header ref={toolbarRef} className="topbar" data-workspace-mode={mode} tabIndex={-1} inert={!!drawer}>
        <div className="topbar-main">
          <ProfileBoundary id="project-operations">
            <ProjectControls actions={project} onSave={onSave} />
          </ProfileBoundary>
          <Transport {...transport} />
          <ProfileBoundary id="toolbar-static">
            <div className="studio-controls">
              <Button icon="playtest" className="playtest-entry" onClick={onPlaytest}
                tip="试玩当前难度" shortcut="F9" aria-label="试玩" aria-keyshortcuts="F9">试玩</Button>
              <ProjectResources {...resources} />
              <span className="tool-divider" />
              <Popover label="声音" icon="sound" trigger={null}>
                <SoundLevels />
              </Popover>
              <Button variant="quiet" icon="settings" aria-label="编辑器设置" tip="编辑器设置" onClick={() => setSettings(true)} />
              <Button variant="quiet" icon="info" aria-label="关于" tip="关于 In Falsus Chart Studio" onClick={onAbout} />
              {mode === "focus" && (
                <Button icon="exit" className="focus-exit-button" aria-label="退出沉浸模式"
                  tip="退出沉浸编辑" shortcut="F10" onClick={toggleMode}>退出沉浸</Button>
              )}
            </div>
          </ProfileBoundary>
        </div>
        <ProfileBoundary id="toolbar-static">
          <div className="topbar-secondary">
            {layout.toolsDrawer && (
              <Button icon="tools" variant="quiet" compact aria-label="工具" tip="制谱工具"
                aria-controls="workspace-tools-panel" aria-haspopup="dialog" aria-expanded={drawer === "tools"}
                onClick={() => openDrawer("tools")} />
            )}
            <DifficultyTabs onAddDifficulty={onAddDifficulty} onRemoveDifficulty={onRemoveDifficulty} />
            <EditingControls />
          </div>
        </ProfileBoundary>
      </header>
      <StudioSettings open={settings} onClose={() => setSettings(false)} />
    </>
  );
}
