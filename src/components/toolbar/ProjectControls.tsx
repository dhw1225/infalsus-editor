import { useRef } from "react";
import { useShallow } from "zustand/react/shallow";
import { useEditorStore } from "../../store/editorStore";
import { BrandMark } from "../../ui/BrandMark";
import { Button } from "../../ui/Button";
import { Icon } from "../../ui/Icon";
import { Popover } from "../../ui/Popover";
import { ProjectFiles, type ProjectActions } from "../ProjectFiles";

export function ProjectControls({ actions, onSave }: { actions: ProjectActions; onSave: () => void }) {
  const { title, dirty, canUndo, canRedo, undo, redo } = useEditorStore(useShallow((state) => ({
    title: state.bundle?.manifest.metadata.title,
    dirty: state.dirty,
    canUndo: state.past.length > 0 && !state.playing && !state.noteEditGesture,
    canRedo: state.future.length > 0 && !state.playing && !state.noteEditGesture,
    undo: state.undo,
    redo: state.redo,
  })));
  const status = dirty ? "未保存" : "已保存";
  return (
    <div className="project-operations">
      <ProjectFiles actions={actions}>
        {(pick) => (
          <Popover
            label="工程菜单"
            className="project-menu"
            align="start"
            trigger={(
              <>
                <BrandMark compact />
                <span className="project-identity" data-tip={title || "未命名工程"}>
                  <strong className="project-title truncate">{title || "未命名工程"}</strong>
                  <small className={dirty ? "dirty" : "saved"}>{status}</small>
                </span>
                <Icon name="down" />
              </>
            )}
          >
            {(close) => {
              const run = (action: () => void) => () => { close(); action(); };
              return (
                <div className="project-options">
                  <div className="project-menu-title">{title || "未命名工程"}</div>
                  <Button variant="quiet" icon="new" onClick={run(actions.onNew)}>新建</Button>
                  {actions.desktopRuntime && <Button variant="quiet" icon="open" onClick={run(actions.onOpen)}>打开工程 JSON</Button>}
                  <Button variant="quiet" icon="save" onClick={run(onSave)}>
                    {actions.desktopRuntime ? "保存工程" : "保存便携工程"} <kbd>Ctrl+S</kbd>
                  </Button>
                  <hr />
                  <Button variant="quiet" icon="chart" onClick={run(pick.native)}>导入原生谱面 <small>SPC / TXT</small></Button>
                  <Button variant="quiet" icon="portable" onClick={run(pick.portable)}>导入便携工程 <small>JSON</small></Button>
                </div>
              );
            }}
          </Popover>
        )}
      </ProjectFiles>
      <Button
        variant="quiet" icon="save" className="project-save"
        aria-label="保存工程" tip={actions.desktopRuntime ? "保存工程" : "保存便携工程 JSON"} shortcut="Ctrl+S"
        onClick={onSave}
      />
      <span className="tool-divider" />
      <Button variant="quiet" icon="undo" aria-label="撤销" tip="撤销" shortcut="Ctrl+Z" disabled={!canUndo} onClick={undo} />
      <Button variant="quiet" icon="redo" aria-label="重做" tip="重做" shortcut="Ctrl+Y" disabled={!canRedo} onClick={redo} />
    </div>
  );
}

export interface ResourceProps {
  audioName?: string;
  jacketName?: string;
  audioMissing?: boolean;
  jacketMissing?: boolean;
  desktopRuntime: boolean;
  onAudioFile: (file: File) => void;
  onJacketFile: (file: File) => void;
  onDesktopAudio: () => void;
  onDesktopJacket: () => void;
}

export function ProjectResources(props: ResourceProps) {
  return (
    <div className="resource-controls" role="group" aria-label="工程资源">
      <ResourcePicker
        kind="音频" name={props.audioName} missing={props.audioMissing}
        accept="audio/*,.wav,.mp3,.ogg" onFile={props.onAudioFile}
        onPick={props.desktopRuntime ? props.onDesktopAudio : undefined}
      />
      <ResourcePicker
        kind="曲绘" name={props.jacketName} missing={props.jacketMissing}
        accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp" onFile={props.onJacketFile}
        onPick={props.desktopRuntime ? props.onDesktopJacket : undefined}
      />
    </div>
  );
}

function ResourcePicker({ kind, name, missing, accept, onFile, onPick }: {
  kind: "音频" | "曲绘";
  name?: string;
  missing?: boolean;
  accept: string;
  onFile: (file: File) => void;
  onPick?: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const label = name ? missing ? `重新选择${kind}：${name}` : name : `导入${kind}`;
  return (
    <>
      <Button
        variant="quiet"
        icon={kind === "音频" ? "music" : "image"}
        className={missing ? "resource-missing" : name ? "resource-loaded" : ""}
        onClick={() => onPick ? onPick() : input.current?.click()}
        aria-label={label}
        tip={label}
        data-detail={name && !missing ? `点击替换${kind}` : undefined}
      >
        {label}
      </Button>
      <input hidden ref={input} type="file" accept={accept} onChange={(event) => {
        const file = event.target.files?.[0];
        if (file) onFile(file);
        event.currentTarget.value = "";
      }} />
    </>
  );
}
