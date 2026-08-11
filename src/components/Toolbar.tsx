import { useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  DIFFICULTIES,
  DIFFICULTY_LABELS,
  parsePlaybackRateInput,
  snapSubdivisionLabel,
} from "../core";
import { useEditorStore } from "../store/editorStore";
import { usePlaybackPositionStore } from "../store/playbackPositionStore";
import { ProfileBoundary } from "../performance/performanceProbe";

const COMMON_PLAYBACK_RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2] as const;
const SNAP_SUBDIVISIONS = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64] as const;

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

function PlaybackRateControl() {
  const playbackRate = useEditorStore((state) => state.playbackRate);
  const setPlaybackRate = useEditorStore((state) => state.setPlaybackRate);
  const setStatusMessage = useEditorStore((state) => state.setStatusMessage);
  const [draft, setDraft] = useState(playbackRate.toFixed(2));
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (!editing) setDraft(playbackRate.toFixed(2));
  }, [editing, playbackRate]);

  const applyRate = (parsed: number) => {
    setEditing(false);
    setPlaybackRate(parsed);
    setDraft(parsed.toFixed(2));
    setStatusMessage(`播放倍率：${parsed.toFixed(2)}×`);
  };

  const commit = () => {
    const parsed = parsePlaybackRateInput(draft);
    setEditing(false);
    if (parsed === undefined) {
      setDraft(playbackRate.toFixed(2));
      setStatusMessage("播放倍率必须是 0.01–9.99 的普通十进制数字");
      return;
    }
    applyRate(parsed);
  };

  return (
    <label className="playback-rate-field" title="播放倍率">
      <input
        aria-label="播放倍率"
        inputMode="decimal"
        value={draft}
        onFocus={() => setEditing(true)}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
      />
      <span>×</span>
      <select
        aria-label="常用播放倍率"
        value=""
        onChange={(event) => {
          const parsed = parsePlaybackRateInput(event.target.value);
          if (parsed !== undefined) applyRate(parsed);
        }}
      >
        <option value="">常用</option>
        {COMMON_PLAYBACK_RATES.map((rate) => (
          <option key={rate} value={rate.toFixed(2)}>{rate.toFixed(2)}</option>
        ))}
      </select>
    </label>
  );
}

function CurrentTimeField({ onSeek }: { onSeek: (timeUs: number) => void }) {
  const currentTimeUs = usePlaybackPositionStore((state) => state.currentTimeUs);
  const setStatusMessage = useEditorStore((state) => state.setStatusMessage);
  const [draft, setDraft] = useState((currentTimeUs / 1_000_000).toFixed(3));
  const [editing, setEditing] = useState(false);
  const cancelNextBlurRef = useRef(false);

  useEffect(() => {
    if (!editing) setDraft((currentTimeUs / 1_000_000).toFixed(3));
  }, [currentTimeUs, editing]);

  const cancel = () => {
    setDraft((currentTimeUs / 1_000_000).toFixed(3));
    setEditing(false);
  };

  const commit = () => {
    if (cancelNextBlurRef.current) {
      cancelNextBlurRef.current = false;
      return;
    }
    if (!editing) return;
    const seconds = Number(draft);
    const timeUs = Math.round(seconds * 1_000_000);
    setEditing(false);
    if (!Number.isFinite(seconds) || !Number.isSafeInteger(timeUs)) {
      setDraft((currentTimeUs / 1_000_000).toFixed(3));
      setStatusMessage("当前时间必须是可表示的有限数值");
      return;
    }
    onSeek(timeUs);
  };

  return (
    <label className="time-field">
      <input
        aria-label="当前时间"
        type="number"
        step="0.001"
        value={draft}
        onFocus={() => setEditing(true)}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key === "Escape") {
            event.preventDefault();
            cancelNextBlurRef.current = true;
            cancel();
            event.currentTarget.blur();
          }
        }}
      />
      <span>s</span>
    </label>
  );
}

export function Toolbar({ audioName, jacketName, audioMissing, jacketMissing, desktopRuntime, onAudioFile, onJacketFile, onDesktopAudio, onDesktopJacket, onPortableProject, onNew, onAddDifficulty, onRemoveDifficulty, onSave, onTogglePlayback, onSeek }: ToolbarProps) {
  const toolbarRef = useRef<HTMLElement>(null);
  const audioInput = useRef<HTMLInputElement>(null);
  const jacketInput = useRef<HTMLInputElement>(null);
  const projectInput = useRef<HTMLInputElement>(null);
  const state = useEditorStore(useShallow((editor) => ({
    activeDifficulty: editor.activeDifficulty,
    bundle: editor.bundle,
    canRedo: editor.future.length > 0,
    canUndo: editor.past.length > 0,
    dirty: editor.dirty,
    hitSoundVolume: editor.hitSoundVolume,
    playing: editor.playing,
    setActiveDifficulty: editor.setActiveDifficulty,
    setHitSoundVolume: editor.setHitSoundVolume,
    setShowGroundGrid: editor.setShowGroundGrid,
    setShowSkyGrid: editor.setShowSkyGrid,
    setSnapEnabled: editor.setSnapEnabled,
    setSnapSubdivision: editor.setSnapSubdivision,
    setTrackSpeed: editor.setTrackSpeed,
    showGroundGrid: editor.showGroundGrid,
    showSkyGrid: editor.showSkyGrid,
    snapEnabled: editor.snapEnabled,
    snapSubdivision: editor.snapSubdivision,
    trackSpeed: editor.trackSpeed,
    undo: editor.undo,
    redo: editor.redo,
  })));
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
        <ProfileBoundary id="toolbar-static">
          <div className="brand-block"><span className="brand-mark">IF</span><div><strong>CHART STUDIO</strong><small>UNOFFICIAL / LOCAL</small></div></div>
        </ProfileBoundary>
        <ProfileBoundary id="toolbar-static">
          <ProfileBoundary id="project-operations">
            <div className="toolbar-group">
              <button type="button" onClick={onNew}>新建</button>
              <button type="button" className={dirty ? "dirty" : ""} onClick={onSave}>保存{dirty ? " •" : ""}</button>
              <button type="button" onClick={() => projectInput.current?.click()} title="浏览器模式便携工程">导入 JSON</button>
              <input hidden ref={projectInput} type="file" accept=".json,.ifproj.json" onChange={(event) => { const file = event.target.files?.[0]; if (file) onPortableProject(file); event.currentTarget.value = ""; }} />
            </div>
          </ProfileBoundary>
        </ProfileBoundary>
        <div className="toolbar-group transport-controls">
          <ProfileBoundary id="toolbar-static">
            <>
              <button type="button" disabled={!state.canUndo} onClick={state.undo} title="Ctrl+Z">↶</button>
              <button type="button" disabled={!state.canRedo} onClick={state.redo} title="Ctrl+Y">↷</button>
              <button type="button" className="play-button" onClick={onTogglePlayback}>{playing ? "Ⅱ" : "▶"}</button>
            </>
          </ProfileBoundary>
          <ProfileBoundary id="time-readout">
            <CurrentTimeField onSeek={onSeek} />
          </ProfileBoundary>
          <ProfileBoundary id="toolbar-static">
            <>
              <PlaybackRateControl />
              <button type="button" onClick={() => desktopRuntime ? onDesktopAudio() : audioInput.current?.click()}>{audioName ? audioMissing ? `重新选择音频：${audioName}` : `♫ ${audioName}` : "导入音频"}</button>
              <input hidden ref={audioInput} type="file" accept="audio/*,.wav,.mp3,.ogg" onChange={(event) => { const file = event.target.files?.[0]; if (file) onAudioFile(file); event.currentTarget.value = ""; }} />
              <button type="button" onClick={() => desktopRuntime ? onDesktopJacket() : jacketInput.current?.click()}>{jacketName ? jacketMissing ? `重新选择曲绘：${jacketName}` : `▣ ${jacketName}` : "导入曲绘"}</button>
              <input hidden ref={jacketInput} type="file" accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp" onChange={(event) => { const file = event.target.files?.[0]; if (file) onJacketFile(file); event.currentTarget.value = ""; }} />
            </>
          </ProfileBoundary>
        </div>
        <ProfileBoundary id="toolbar-static">
          <>
            <div className="toolbar-spacer" />
            <div className="project-title" title={bundle.manifest.metadata.title}>{bundle.manifest.metadata.title || "未命名工程"}</div>
          </>
        </ProfileBoundary>
      </div>
      <div className="topbar-secondary">
        <ProfileBoundary id="toolbar-static">
          <nav className="difficulty-tabs" aria-label="难度">
            {difficulties.map((difficulty) => <button type="button" key={difficulty} className={difficulty === activeDifficulty ? "active" : ""} onClick={() => state.setActiveDifficulty(difficulty)}>{DIFFICULTY_LABELS[difficulty]}</button>)}
            {difficulties.length < DIFFICULTIES.length && <button type="button" className="difficulty-add" onClick={onAddDifficulty}>＋ 添加难度</button>}
            {difficulties.length > 1 && <button type="button" className="difficulty-remove" onClick={onRemoveDifficulty}>移除当前</button>}
          </nav>
        </ProfileBoundary>
        <ProfileBoundary id="toolbar-static">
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
          <label>分音<select value={state.snapSubdivision} onChange={(event) => state.setSnapSubdivision(Number(event.target.value))}>{SNAP_SUBDIVISIONS.map((subdivision) => <option key={subdivision} value={subdivision}>{snapSubdivisionLabel(subdivision)}</option>)}</select></label>
          <label className="toggle-label"><input type="checkbox" checked={state.snapEnabled} onChange={(event) => state.setSnapEnabled(event.target.checked)} />吸附</label>
          <label>谱面流速<input className="range" type="range" min={0.5} max={10} step={0.1} value={state.trackSpeed} onChange={(event) => state.setTrackSpeed(Number(event.target.value))} /><span>{state.trackSpeed.toFixed(1)}</span></label>
          <div className="grid-toggle-group" role="group" aria-label="平面网格">
            <button
              type="button"
              className={`grid-toggle ground ${state.showGroundGrid ? "active" : ""}`}
              aria-pressed={state.showGroundGrid}
              title={state.showGroundGrid ? "隐藏 GROUND 分音网格" : "显示 GROUND 分音网格"}
              onClick={() => state.setShowGroundGrid(!state.showGroundGrid)}
            >
              GROUND 网格
            </button>
            <button
              type="button"
              className={`grid-toggle sky ${state.showSkyGrid ? "active" : ""}`}
              aria-pressed={state.showSkyGrid}
              title={state.showSkyGrid ? "隐藏 SKY 分音网格" : "显示 SKY 分音网格"}
              onClick={() => state.setShowSkyGrid(!state.showSkyGrid)}
            >
              SKY 网格
            </button>
          </div>
          </div>
        </ProfileBoundary>
      </div>
    </header>
  );
}
