import { useRef, useState } from "react";
import { DIFFICULTY_LABELS, type Difficulty } from "../core";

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
        <div className="welcome-brand"><span>IF</span></div>
        <p className="panel-kicker">IN FALSUS CHART STUDIO</p>
        <h1>开始创作</h1>
        <p>创建一张难度谱面，或从原生 SPC 文本导入一个全新的工程。</p>
        <div className="welcome-actions">
          <button type="button" className="primary" onClick={onNew}>新建工程</button>
          {desktopRuntime && <button type="button" onClick={onOpen}>打开工程文件夹</button>}
          <button type="button" onClick={() => desktopRuntime ? onDesktopNativeChart() : nativeChartInput.current?.click()}>导入原生谱面</button>
          <button type="button" onClick={() => projectInput.current?.click()}>导入便携工程</button>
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
  onCancel: () => void;
  onSubmit: (difficulty: Difficulty, level: string) => void;
}

export function DifficultyDialog({
  mode,
  difficulties,
  onCancel,
  onSubmit,
}: DifficultyDialogProps) {
  const [difficulty, setDifficulty] = useState<Difficulty>(difficulties[0] ?? "minimal");
  const [level, setLevel] = useState("");
  const isNative = mode === "native";
  return (
    <div className="dialog-backdrop" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onCancel();
    }}>
      <section className="project-dialog" role="dialog" aria-modal="true" aria-labelledby="difficulty-dialog-title">
        <p className="panel-kicker">{isNative ? "IMPORT NATIVE CHART" : mode === "create" ? "NEW PROJECT" : "ADD CHART"}</p>
        <h2 id="difficulty-dialog-title">{isNative ? "选择原生谱面难度" : mode === "create" ? "创建首个难度" : "添加难度谱面"}</h2>
        <label className="dialog-field">
          <span>难度</span>
          <select value={difficulty} onChange={(event) => setDifficulty(event.target.value as Difficulty)} autoFocus>
            {difficulties.map((item) => (
              <option key={item} value={item}>{DIFFICULTY_LABELS[item]}</option>
            ))}
          </select>
        </label>
        <label className="dialog-field">
          <span>定数</span>
          <input value={level} onChange={(event) => setLevel(event.target.value)} placeholder="可留空，例如 10 或 10+" />
        </label>
        {mode === "add" && <p className="dialog-hint">将复制当前谱面的基础 BPM、拍号和偏移；音符与控制事件保持为空。</p>}
        {isNative && <p className="dialog-hint">原生文本不包含曲名、难度或定数；这些信息只写入新工程 manifest。</p>}
        <div className="dialog-actions">
          <button type="button" onClick={onCancel}>取消</button>
          <button type="button" className="primary" onClick={() => onSubmit(difficulty, level)}>
            {isNative ? "导入并创建工程" : mode === "create" ? "创建工程" : "添加难度"}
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
