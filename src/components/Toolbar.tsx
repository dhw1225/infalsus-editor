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
import { BrandMark } from "../ui/BrandMark";
import { Button } from "../ui/Button";
import { Field } from "../ui/Field";
import { Popover } from "../ui/Popover";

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
  onAbout: () => void;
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

export function Toolbar({ audioName, jacketName, audioMissing, jacketMissing, desktopRuntime, onAudioFile, onJacketFile, onDesktopAudio, onDesktopJacket, onPortableProject, onNew, onAddDifficulty, onRemoveDifficulty, onSave, onTogglePlayback, onSeek, onAbout }: ToolbarProps) {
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
    metronomeVolume: editor.metronomeVolume,
    playing: editor.playing,
    setActiveDifficulty: editor.setActiveDifficulty,
    setHitSoundVolume: editor.setHitSoundVolume,
    setMetronomeVolume: editor.setMetronomeVolume,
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
          <BrandMark />
        </ProfileBoundary>
        <ProfileBoundary id="project-operations">
          <div className="toolbar-group project-operations">
            <Button compact icon="new" onClick={onNew} title="新建工程">新建</Button>
            <Button compact icon="save" className={dirty ? "dirty" : ""} onClick={onSave} title="保存工程 (Ctrl+S)">保存{dirty ? " •" : ""}</Button>
            <Button compact icon="import" onClick={() => projectInput.current?.click()} title="导入便携工程">导入</Button>
            <input hidden ref={projectInput} type="file" accept=".json,.ifproj.json" onChange={(event) => { const file = event.target.files?.[0]; if (file) onPortableProject(file); event.currentTarget.value = ""; }} />
          </div>
        </ProfileBoundary>
        <div className="toolbar-group transport-controls">
          <ProfileBoundary id="toolbar-static">
            <>
              <Button compact variant="quiet" icon="undo" aria-label="撤销" disabled={!state.canUndo} onClick={state.undo} title="撤销 (Ctrl+Z)" />
              <Button compact variant="quiet" icon="redo" aria-label="重做" disabled={!state.canRedo} onClick={state.redo} title="重做 (Ctrl+Y)" />
              <Button compact variant="primary" icon={playing ? "pause" : "play"} aria-label={playing ? "暂停" : "播放"} className="play-button" onClick={onTogglePlayback}><span className="legacy-glyph">{playing ? "Ⅱ" : "▶"}</span></Button>
            </>
          </ProfileBoundary>
          <ProfileBoundary id="time-readout">
            <CurrentTimeField onSeek={onSeek} />
          </ProfileBoundary>
          <ProfileBoundary id="toolbar-static">
            <PlaybackRateControl />
          </ProfileBoundary>
        </div>
        <ProfileBoundary id="toolbar-static">
          <>
            <div className="toolbar-spacer" />
            <div className="project-identity">
              <span className={`project-state-dot ${dirty ? "dirty" : "saved"}`} aria-hidden="true" />
              <div className="project-title" title={bundle.manifest.metadata.title}>{bundle.manifest.metadata.title || "未命名工程"}</div>
            </div>
            <Button compact variant="quiet" icon="info" aria-label="关于" title="关于 In Falsus Chart Studio" onClick={onAbout} />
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
            <label>分音<select value={state.snapSubdivision} onChange={(event) => state.setSnapSubdivision(Number(event.target.value))}>{SNAP_SUBDIVISIONS.map((subdivision) => <option key={subdivision} value={subdivision}>{snapSubdivisionLabel(subdivision)}</option>)}</select></label>
            <label className="toggle-label"><input type="checkbox" checked={state.snapEnabled} onChange={(event) => state.setSnapEnabled(event.target.checked)} />吸附</label>
            <label className="track-speed-control">谱面流速<input className="range" type="range" min={0.5} max={10} step={0.1} value={state.trackSpeed} onChange={(event) => state.setTrackSpeed(Number(event.target.value))} /><span>{state.trackSpeed.toFixed(1)}</span></label>
            <div className="resource-controls" role="group" aria-label="工程资源">
              <Button compact variant="quiet" icon="music" className={audioMissing ? "resource-missing" : ""} onClick={() => desktopRuntime ? onDesktopAudio() : audioInput.current?.click()} title={audioName ?? "导入音频"}>{audioName ? audioMissing ? `重新选择音频：${audioName}` : audioName : "导入音频"}</Button>
              <input hidden ref={audioInput} type="file" accept="audio/*,.wav,.mp3,.ogg" onChange={(event) => { const file = event.target.files?.[0]; if (file) onAudioFile(file); event.currentTarget.value = ""; }} />
              <Button compact variant="quiet" icon="image" className={jacketMissing ? "resource-missing" : ""} onClick={() => desktopRuntime ? onDesktopJacket() : jacketInput.current?.click()} title={jacketName ?? "导入曲绘"}>{jacketName ? jacketMissing ? `重新选择曲绘：${jacketName}` : jacketName : "导入曲绘"}</Button>
              <input hidden ref={jacketInput} type="file" accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp" onChange={(event) => { const file = event.target.files?.[0]; if (file) onJacketFile(file); event.currentTarget.value = ""; }} />
            </div>
            <Popover label="视图" icon="view">
              <div className="popover-stack">
                <p className="panel-kicker">CANVAS VIEW</p>
                <div className="grid-toggle-group" role="group" aria-label="平面网格">
                  <Button compact className={`grid-toggle ground ${state.showGroundGrid ? "active" : ""}`} aria-pressed={state.showGroundGrid} onClick={() => state.setShowGroundGrid(!state.showGroundGrid)}>GROUND 网格</Button>
                  <Button compact className={`grid-toggle sky ${state.showSkyGrid ? "active" : ""}`} aria-pressed={state.showSkyGrid} onClick={() => state.setShowSkyGrid(!state.showSkyGrid)}>SKY 网格</Button>
                </div>
              </div>
            </Popover>
            <Popover label="声音" icon="sound">
              <div className="popover-stack sound-settings">
                <p className="panel-kicker">EDITOR SOUND</p>
                <Field label="按键音" className="range-field">
                  <input className="range" type="range" min={0} max={1} step={0.01} value={state.hitSoundVolume} aria-label="按键音量" onChange={(event) => state.setHitSoundVolume(Number(event.target.value))} />
                  <output>{Math.round(state.hitSoundVolume * 100)}%</output>
                </Field>
                <Field label="节拍器" className="range-field">
                  <input className="range" type="range" min={0} max={1} step={0.01} value={state.metronomeVolume} aria-label="节拍器音量" onChange={(event) => state.setMetronomeVolume(Number(event.target.value))} />
                  <output>{Math.round(state.metronomeVolume * 100)}%</output>
                </Field>
              </div>
            </Popover>
          </div>
        </ProfileBoundary>
      </div>
    </header>
  );
}
