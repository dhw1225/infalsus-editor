import { useEffect, useRef } from "react";
import { DIFFICULTIES, DIFFICULTY_LABELS } from "../core";
import { useEditorStore } from "../store/editorStore";

interface ToolbarProps {
  audioName?: string;
  jacketName?: string;
  audioMissing?: boolean;
  jacketMissing?: boolean;
  desktopRuntime: boolean;
  onAudioFile: (file: File) => void;
  onJacketFile: (file: File) => void;
  onDesktopAudio: () => void;
  onDesktopJacket: () => void;
  onPortableProject: (file: File) => void;
  onNew: () => void;
  onAddDifficulty: () => void;
  onRemoveDifficulty: () => void;
  onSave: () => void;
  onTogglePlayback: () => void;
  onSeek: (timeUs: number) => void;
}

export function Toolbar({ audioName, jacketName, audioMissing, jacketMissing, desktopRuntime, onAudioFile, onJacketFile, onDesktopAudio, onDesktopJacket, onPortableProject, onNew, onAddDifficulty, onRemoveDifficulty, onSave, onTogglePlayback, onSeek }: ToolbarProps) {
  const toolbarRef = useRef<HTMLElement>(null);
  const audioInput = useRef<HTMLInputElement>(null);
  const jacketInput = useRef<HTMLInputElement>(null);
  const projectInput = useRef<HTMLInputElement>(null);
  const state = useEditorStore();
  const { bundle, activeDifficulty, dirty, playing } = state;

  useEffect(() => {
    // The startup difficulty dialog owns focus. Explicitly hand it back when
    // the editor replaces that dialog with the main toolbar, including in WebView2.
    toolbarRef.current?.focus({ preventScroll: true });
  }, []);

  if (!bundle || !activeDifficulty) return null;
  const difficulties = DIFFICULTIES.filter((difficulty) => bundle.charts[difficulty]);
  return (
    <header ref={toolbarRef} className="topbar" tabIndex={-1}>
      <div className="topbar-main">
        <div className="brand-block"><span className="brand-mark">IF</span><div><strong>CHART STUDIO</strong><small>UNOFFICIAL / LOCAL</small></div></div>
        <div className="toolbar-group">
          <button type="button" onClick={onNew}>新建</button>
          <button type="button" className={dirty ? "dirty" : ""} onClick={onSave}>保存{dirty ? " •" : ""}</button>
          <button type="button" onClick={() => projectInput.current?.click()} title="浏览器模式便携工程">导入 JSON</button>
          <input hidden ref={projectInput} type="file" accept=".json,.ifproj.json" onChange={(event) => { const file = event.target.files?.[0]; if (file) onPortableProject(file); event.currentTarget.value = ""; }} />
        </div>
        <div className="toolbar-group transport-controls">
          <button type="button" disabled={state.past.length === 0} onClick={state.undo} title="Ctrl+Z">↶</button>
          <button type="button" disabled={state.future.length === 0} onClick={state.redo} title="Ctrl+Y">↷</button>
          <button type="button" className="play-button" onClick={onTogglePlayback}>{playing ? "Ⅱ" : "▶"}</button>
          <label className="time-field"><input type="number" step="0.001" value={(state.currentTimeUs / 1_000_000).toFixed(3)} onChange={(event) => onSeek(Number(event.target.value) * 1_000_000)} /><span>s</span></label>
          <select value={state.playbackRate} onChange={(event) => state.setPlaybackRate(Number(event.target.value))} title="播放倍率"><option value={0.25}>0.25×</option><option value={0.5}>0.5×</option><option value={0.75}>0.75×</option><option value={1}>1.0×</option><option value={1.25}>1.25×</option><option value={1.5}>1.5×</option><option value={2}>2.0×</option></select>
          <button type="button" onClick={() => desktopRuntime ? onDesktopAudio() : audioInput.current?.click()}>{audioName ? audioMissing ? `重新选择音频：${audioName}` : `♫ ${audioName}` : "导入音频"}</button>
          <input hidden ref={audioInput} type="file" accept="audio/*,.wav,.mp3,.ogg" onChange={(event) => { const file = event.target.files?.[0]; if (file) onAudioFile(file); event.currentTarget.value = ""; }} />
          <button type="button" onClick={() => desktopRuntime ? onDesktopJacket() : jacketInput.current?.click()}>{jacketName ? jacketMissing ? `重新选择曲绘：${jacketName}` : `▣ ${jacketName}` : "导入曲绘"}</button>
          <input hidden ref={jacketInput} type="file" accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp" onChange={(event) => { const file = event.target.files?.[0]; if (file) onJacketFile(file); event.currentTarget.value = ""; }} />
        </div>
        <div className="toolbar-spacer" />
        <div className="project-title" title={bundle.manifest.metadata.title}>{bundle.manifest.metadata.title || "未命名工程"}</div>
      </div>
      <div className="topbar-secondary">
        <nav className="difficulty-tabs" aria-label="难度">
          {difficulties.map((difficulty) => <button type="button" key={difficulty} className={difficulty === activeDifficulty ? "active" : ""} onClick={() => state.setActiveDifficulty(difficulty)}>{DIFFICULTY_LABELS[difficulty]}</button>)}
          {difficulties.length < DIFFICULTIES.length && <button type="button" className="difficulty-add" onClick={onAddDifficulty}>＋ 添加难度</button>}
          {difficulties.length > 1 && <button type="button" className="difficulty-remove" onClick={onRemoveDifficulty}>移除当前</button>}
        </nav>
        <div className="secondary-controls">
          <label className="hit-sound-control">
            按键音
            <input
              className="range"
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={state.hitSoundVolume}
              aria-label="按键音量"
              onChange={(event) => state.setHitSoundVolume(Number(event.target.value))}
            />
            <span>{Math.round(state.hitSoundVolume * 100)}%</span>
          </label>
          <label>分音<select value={state.snapSubdivision} onChange={(event) => state.setSnapSubdivision(Number(event.target.value))}><option value={1}>1/1</option><option value={2}>1/2</option><option value={3}>1/3</option><option value={4}>1/4</option><option value={6}>1/6</option><option value={8}>1/8</option><option value={12}>1/12</option><option value={16}>1/16</option><option value={24}>1/24</option><option value={32}>1/32</option><option value={48}>1/48</option><option value={64}>1/64</option></select></label>
          <label className="toggle-label"><input type="checkbox" checked={state.snapEnabled} onChange={(event) => state.setSnapEnabled(event.target.checked)} />吸附</label>
          <label>谱面流速<input className="range" type="range" min={0.5} max={10} step={0.1} value={state.trackSpeed} onChange={(event) => state.setTrackSpeed(Number(event.target.value))} /><span>{state.trackSpeed.toFixed(1)}</span></label>
        </div>
      </div>
    </header>
  );
}
