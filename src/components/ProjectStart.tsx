import { useRef, useState } from "react";
import { DIFFICULTY_LABELS, type Difficulty } from "../core";
import {
  isValidWindowsProjectFolderName,
  suggestProjectFolderName,
} from "../persistence/projectPersistence";
import { BrandMark } from "../ui/BrandMark";
import { Button } from "../ui/Button";

interface WelcomeScreenProps {
  desktopRuntime: boolean;
  onNew: () => void;
  onOpen: () => void;
  onPortableProject: (file: File) => void;
  onNativeChartFile: (file: File) => void;
  onDesktopNativeChart: () => void;
}

export function WelcomeScreen({
  desktopRuntime,
  onNew,
  onOpen,
  onPortableProject,
  onNativeChartFile,
  onDesktopNativeChart,
}: WelcomeScreenProps) {
  const projectInput = useRef<HTMLInputElement>(null);
  const nativeChartInput = useRef<HTMLInputElement>(null);
  return (
    <main className="welcome-screen">
      <section className="welcome-card">
        <div className="welcome-brand"><BrandMark compact /></div>
        <p className="panel-kicker">IN FALSUS CHART STUDIO</p>
        <h1>开始创作</h1>
        <p>创建一张难度谱面，或从原生 SPC 文本导入一个全新的工程。</p>
        <div className="welcome-actions">
          <Button className="primary" variant="primary" icon="new" onClick={onNew}>新建工程</Button>
          {desktopRuntime && <Button icon="import" onClick={onOpen}>打开工程 JSON</Button>}
          <Button icon="import" onClick={() => desktopRuntime ? onDesktopNativeChart() : nativeChartInput.current?.click()}>导入原生谱面</Button>
          <Button icon="import" onClick={() => projectInput.current?.click()}>导入便携工程</Button>
          <input
            hidden
            ref={nativeChartInput}
            type="file"
            accept=".spc,.txt,text/plain"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) onNativeChartFile(file);
              event.currentTarget.value = "";
            }}
          />
          <input
            hidden
            ref={projectInput}
            type="file"
            accept=".json,.ifproj.json"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) onPortableProject(file);
              event.currentTarget.value = "";
            }}
          />
        </div>
      </section>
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
    <div className="dialog-backdrop" onMouseDown={(event) => {
      if (!submitting && event.target === event.currentTarget) onCancel();
    }}>
      <section className="project-dialog" role="dialog" aria-modal="true" aria-labelledby="difficulty-dialog-title">
        <p className="panel-kicker">{isNative ? "IMPORT NATIVE CHART" : mode === "create" ? "NEW PROJECT" : "ADD CHART"}</p>
        <h2 id="difficulty-dialog-title">{isNative ? "选择原生谱面难度" : mode === "create" ? "创建首个难度" : "添加难度谱面"}</h2>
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
              autoFocus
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
            <small>工程名会原样保留；这里只决定磁盘文件夹名称。</small>
          </label>
        )}
        <label className="dialog-field">
          <span>难度</span>
          <select value={difficulty} disabled={submitting} onChange={(event) => setDifficulty(event.target.value as Difficulty)} autoFocus={!ownsProject}>
            {difficulties.map((item) => (
              <option key={item} value={item}>{DIFFICULTY_LABELS[item]}</option>
            ))}
          </select>
        </label>
        <label className="dialog-field">
          <span>定数</span>
          <input value={level} disabled={submitting} onChange={(event) => setLevel(event.target.value)} placeholder="可留空，例如 10 或 10+" />
        </label>
        {mode === "add" && <p className="dialog-hint">将复制当前谱面的基础 BPM、拍号和偏移；音符与控制事件保持为空。</p>}
        {isNative && <p className="dialog-hint">原生文本不包含曲名、难度或定数；这些信息只写入新工程 manifest。</p>}
        {error && <p className="dialog-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" disabled={submitting} onClick={onCancel}>取消</button>
          <button type="button" className="primary" disabled={submitting} onClick={() => { void submit(); }}>
            {submitting ? "处理中…" : isNative ? "导入并创建工程" : mode === "create" ? "创建工程" : "添加难度"}
          </button>
        </div>
      </section>
    </div>
  );
}

export function AlertDialog({
  title,
  message,
  onClose,
}: {
  title: string;
  message: string;
  onClose: () => void;
}) {
  return (
    <div className="dialog-backdrop">
      <section className="project-dialog alert-dialog" role="alertdialog" aria-modal="true" aria-labelledby="alert-dialog-title">
        <p className="panel-kicker">INPUT REJECTED</p>
        <h2 id="alert-dialog-title">{title}</h2>
        <p className="dialog-message">{message}</p>
        <div className="dialog-actions">
          <button type="button" className="primary" onClick={onClose} autoFocus>知道了</button>
        </div>
      </section>
    </div>
  );
}
