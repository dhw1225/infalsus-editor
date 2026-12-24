import { useRef, useState } from "react";
import { DIFFICULTY_LABELS, type Difficulty } from "../core";
import type { EditorAlert } from "../store/editorState";
import {
  isValidWindowsProjectFolderName,
  suggestProjectFolderName,
} from "../persistence/projectPersistence";
import { BrandMark } from "../ui/BrandMark";
import { Button } from "../ui/Button";
import { StudioArtwork } from "../ui/StudioArtwork";
import { Dialog } from "../ui/Dialog";
import { Icon } from "../ui/Icon";
import { ProjectFiles, type ProjectActions } from "./ProjectFiles";

export function WelcomeScreen({ onAbout, ...actions }: ProjectActions & { onAbout: () => void }) {
  const { desktopRuntime, onNew, onOpen } = actions;
  return (
    <main className="welcome-screen">
      <div className="welcome-art"><StudioArtwork /></div>
      <header className="welcome-heading">
        <BrandMark compact />
        <strong>社区制谱器</strong>
        <span>{desktopRuntime ? "桌面版" : "浏览器版"} · v{__APP_VERSION__}</span>
        <Button variant="quiet" icon="info" onClick={onAbout}>关于</Button>
      </header>
      <section className="welcome-content" aria-label="开始创作">
        <h1>In Falsus <span>Chart Studio</span></h1>
        <ProjectFiles actions={actions}>
          {(pick) => (
            <div className="welcome-actions">
              <Button className="primary" variant="primary" icon="new" onClick={onNew}>新建工程</Button>
              {desktopRuntime && <Button icon="open" onClick={onOpen} aria-label="打开工程 JSON">打开工程</Button>}
              <div className="welcome-imports">
                <Button icon="chart" variant="quiet" aria-label="导入原生谱面" onClick={pick.native}>
                  导入原生谱面 <small>SPC / TXT</small><Icon name="right" />
                </Button>
                <Button icon="portable" variant="quiet" aria-label="导入便携工程" onClick={pick.portable}>
                  导入便携工程 <small>JSON</small><Icon name="right" />
                </Button>
              </div>
            </div>
          )}
        </ProjectFiles>
        <p className="welcome-hint">
          {desktopRuntime
            ? <>新建时选择工程目录，打开时选择其中的 <code>project.ifproj.json</code>。</>
            : <>浏览器版保存时下载便携工程，音频和曲绘需单独保留。<br />要直接读写本地工程目录，请使用桌面版。</>}
        </p>
      </section>
      <footer className="welcome-footer">
        非官方社区工具，与 lowiro 或游戏开发团队无隶属关系。
      </footer>
    </main>
  );
}

interface DifficultyDialogProps {
  mode: "create" | "add" | "native";
  difficulties: Difficulty[];
  desktopRuntime: boolean;
  initialProjectName?: string;
  requireFolderName?: boolean;
  onCancel: () => void;
  onSubmit: (
    difficulty: Difficulty,
    level: string,
    projectName: string,
    folderName: string,
  ) => void | Promise<void>;
}

export function DifficultyDialog({
  mode,
  difficulties,
  desktopRuntime,
  initialProjectName = "",
  requireFolderName = false,
  onCancel,
  onSubmit,
}: DifficultyDialogProps) {
  const [difficulty, setDifficulty] = useState<Difficulty>(difficulties[0] ?? "minimal");
  const [level, setLevel] = useState("");
  const [projectName, setProjectName] = useState(initialProjectName);
  const [folderName, setFolderName] = useState(suggestProjectFolderName(initialProjectName));
  const [folderTouched, setFolderTouched] = useState(false);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const isNative = mode === "native";
  const ownsProject = mode === "create" || isNative;
  const needsFolderName = ownsProject
    && desktopRuntime
    && (requireFolderName || !isValidWindowsProjectFolderName(projectName));
  const submit = async () => {
    if (submittingRef.current) return;
    if (ownsProject && !projectName.trim()) {
      setError("请输入工程名。");
      return;
    }
    const requestedFolder = needsFolderName ? folderName : projectName;
    if (ownsProject && desktopRuntime && !isValidWindowsProjectFolderName(requestedFolder)) {
      setError("请输入可用的 Windows 文件夹名。");
      return;
    }
    setError("");
    submittingRef.current = true;
    setSubmitting(true);
    try {
      await onSubmit(difficulty, level, projectName, requestedFolder);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };
  return (
    <Dialog
      open
      busy={submitting}
      className="project-dialog"
      onClose={onCancel}
      eyebrow={isNative ? "IMPORT  /  SPC" : mode === "create" ? "NEW PROJECT" : "ADD CHART"}
      title={isNative ? "选择原生谱面难度" : mode === "create" ? "新建工程" : "添加难度谱面"}
    >
      <form onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        {ownsProject && (
          <label className="dialog-field">
            <span>工程名</span>
            <input
              value={projectName}
              disabled={submitting}
              onChange={(event) => {
                const next = event.target.value;
                setProjectName(next);
                if (!folderTouched) setFolderName(suggestProjectFolderName(next));
              }}
              placeholder="请输入工程名"
              data-initial-focus
            />
          </label>
        )}
        {needsFolderName && (
          <label className="dialog-field">
            <span>文件夹名</span>
            <input
              value={folderName}
              disabled={submitting}
              onChange={(event) => {
                setFolderTouched(true);
                setFolderName(event.target.value);
              }}
              placeholder="请输入新的文件夹名"
            />
            <small>文件夹名称仅用于磁盘目录，工程名会原样保留。</small>
          </label>
        )}
        <div className="dialog-pair">
          <label className="dialog-field">
            <span>难度</span>
            <select
              value={difficulty}
              disabled={submitting}
              onChange={(event) => setDifficulty(event.target.value as Difficulty)}
              data-initial-focus={!ownsProject || undefined}
            >
              {difficulties.map((item) => (
                <option key={item} value={item}>{DIFFICULTY_LABELS[item]}</option>
              ))}
            </select>
          </label>
          <label className="dialog-field">
            <span>定数</span>
            <input value={level} disabled={submitting} onChange={(event) => setLevel(event.target.value)} placeholder="选填，如 10+" />
          </label>
        </div>
        <p className="dialog-hint">
          {mode === "add" && "沿用当前谱面的基础 BPM、拍号和偏移。新难度从空谱面开始。"}
          {isNative && "原生谱面不含曲名、难度和定数，以上信息将写入新工程。"}
          {mode === "create" && "先选择初始难度，创建后可继续添加其他难度。"}
          {ownsProject && desktopRuntime && "下一步请选择存放新工程的父目录。"}
        </p>
        {error && <p className="dialog-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <Button disabled={submitting} onClick={onCancel} variant="quiet">取消</Button>
          <Button type="submit" className="primary" variant="primary" disabled={submitting}>
            {submitting ? "处理中…" : isNative ? "导入并创建工程" : mode === "create" ? "创建工程" : "添加难度"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function AlertDialog({
  title,
  message,
  detail,
  onClose,
}: EditorAlert & { onClose: () => void }) {
  return (
    <Dialog open alert title={title} eyebrow="操作提示" className="alert-dialog" onClose={onClose}>
      <p className="dialog-message">{message}</p>
      {detail && (
        <details className="dialog-details">
          <summary>错误详情</summary>
          <pre>{detail}</pre>
        </details>
      )}
      <div className="dialog-actions">
        <Button variant="primary" onClick={onClose} data-initial-focus>知道了</Button>
      </div>
    </Dialog>
  );
}
