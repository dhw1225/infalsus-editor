import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useShallow } from "zustand/react/shallow";
import {
  DIFFICULTIES,
  DIFFICULTY_LABELS,
  parsePlaybackRateInput,
  SKY_HORIZONTAL_DENOMINATORS,
  snapSubdivisionLabel,
  type Difficulty,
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

export type WorkspaceMode = "edit" | "focus";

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
  previewSessionActive: boolean;
  previewDisabled: boolean;
  playbackPending: boolean;
  onPreviewPressStart: () => void;
  onPreviewPressEnd: () => void;
  onPreviewPressCancel: () => void;
  onSeek: (timeUs: number) => void;
  onAbout: () => void;
  workspaceMode: WorkspaceMode;
  onToggleWorkspaceMode: () => void;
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

export function CurrentTimeField({ onSeek }: { onSeek: (timeUs: number) => void }) {
  const currentTimeUs = usePlaybackPositionStore((state) => state.currentTimeUs);
  const synchronizedDraft = (currentTimeUs / 1_000_000).toFixed(3);
  const setStatusMessage = useEditorStore((state) => state.setStatusMessage);
  const [draft, setDraft] = useState(synchronizedDraft);
  const [editing, setEditing] = useState(false);
  const [draftDirty, setDraftDirty] = useState(false);
  const cancelNextBlurRef = useRef(false);

  useEffect(() => {
    if (!editing || !draftDirty) setDraft(synchronizedDraft);
  }, [draftDirty, editing, synchronizedDraft]);

  const cancel = () => {
    setDraft(synchronizedDraft);
    setDraftDirty(false);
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
    setDraftDirty(false);
    if (!Number.isFinite(seconds) || !Number.isSafeInteger(timeUs)) {
      setDraft(synchronizedDraft);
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
        value={editing && draftDirty ? draft : synchronizedDraft}
        onFocus={() => setEditing(true)}
        onChange={(event) => {
          setDraft(event.target.value);
          setDraftDirty(true);
        }}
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

interface PreviewPlayButtonProps {
  previewSessionActive: boolean;
  previewDisabled: boolean;
  onPreviewPressStart: () => void;
  onPreviewPressEnd: () => void;
  onPreviewPressCancel: () => void;
}

function PreviewPlayButton({
  previewSessionActive,
  previewDisabled,
  onPreviewPressStart,
  onPreviewPressEnd,
  onPreviewPressCancel,
}: PreviewPlayButtonProps) {
  const pointerIdRef = useRef<number | undefined>(undefined);
  const keyboardKeyRef = useRef<string | undefined>(undefined);
  const label = previewSessionActive ? "预览播放中，松开返回起点" : "长按预览播放";

  const handlePointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0 || (previewDisabled && !previewSessionActive)) return;
    pointerIdRef.current = event.pointerId;
    event.currentTarget.setPointerCapture(event.pointerId);
    onPreviewPressStart();
  };
  const handlePointerUp = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (pointerIdRef.current !== event.pointerId) return;
    pointerIdRef.current = undefined;
    onPreviewPressEnd();
  };
  const handlePointerCancel = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (pointerIdRef.current !== event.pointerId) return;
    pointerIdRef.current = undefined;
    onPreviewPressCancel();
  };
  const handleLostPointerCapture = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (pointerIdRef.current !== event.pointerId) return;
    pointerIdRef.current = undefined;
    onPreviewPressCancel();
  };
  const handleKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat || keyboardKeyRef.current !== undefined || previewSessionActive) return;
    keyboardKeyRef.current = event.key;
    onPreviewPressStart();
  };
  const handleKeyUp = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== keyboardKeyRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    keyboardKeyRef.current = undefined;
    onPreviewPressEnd();
  };
  const handleBlur = () => {
    if (pointerIdRef.current !== undefined) {
      pointerIdRef.current = undefined;
      onPreviewPressCancel();
    }
    if (keyboardKeyRef.current !== undefined) {
      keyboardKeyRef.current = undefined;
      onPreviewPressCancel();
    }
  };

  return (
    <Button
      compact
      variant="quiet"
      icon="play"
      className={"preview-play-button " + (previewSessionActive ? "active" : "")}
      aria-label={label}
      aria-pressed={previewSessionActive}
      disabled={previewDisabled && !previewSessionActive}
      title={label}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onLostPointerCapture={handleLostPointerCapture}
      onKeyDown={handleKeyDown}
      onKeyUp={handleKeyUp}
      onBlur={handleBlur}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      预览
    </Button>
  );
}

export function Toolbar({ audioName, jacketName, audioMissing, jacketMissing, desktopRuntime, onAudioFile, onJacketFile, onDesktopAudio, onDesktopJacket, onPortableProject, onNew, onAddDifficulty, onRemoveDifficulty, onSave, onTogglePlayback, previewSessionActive, previewDisabled, playbackPending, onPreviewPressStart, onPreviewPressEnd, onPreviewPressCancel, onSeek, onAbout, workspaceMode, onToggleWorkspaceMode }: ToolbarProps) {
  const toolbarRef = useRef<HTMLElement>(null);
  const audioInput = useRef<HTMLInputElement>(null);
  const jacketInput = useRef<HTMLInputElement>(null);
  const projectInput = useRef<HTMLInputElement>(null);
  const difficultyTabsRef = useRef<HTMLElement>(null);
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
    setSkySnapDenominator: editor.setSkySnapDenominator,
    setSkySnapEnabled: editor.setSkySnapEnabled,
    setTrackSpeed: editor.setTrackSpeed,
    showGroundGrid: editor.showGroundGrid,
    showSkyGrid: editor.showSkyGrid,
    skySnapDenominator: editor.skySnapDenominator,
    skySnapEnabled: editor.skySnapEnabled,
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
  const activateDifficultyTab = (difficulty: Difficulty, moveFocus = false) => {
    state.setActiveDifficulty(difficulty);
    if (!moveFocus) return;
    window.requestAnimationFrame(() => {
      difficultyTabsRef.current
        ?.querySelector<HTMLButtonElement>(`#difficulty-tab-${difficulty}`)
        ?.focus({ preventScroll: true });
    });
  };
  const onDifficultyTabKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    let nextIndex: number | undefined;
    if (event.key === "ArrowLeft") nextIndex = (index - 1 + difficulties.length) % difficulties.length;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % difficulties.length;
    if (event.key === "Home") nextIndex = 0;
    if (event.key === "End") nextIndex = difficulties.length - 1;
    if (nextIndex === undefined) return;
    event.preventDefault();
    activateDifficultyTab(difficulties[nextIndex], true);
  };
  return (
    <header ref={toolbarRef} className="topbar" data-workspace-mode={workspaceMode} tabIndex={-1}>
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
              <Button compact variant="primary" icon={playing ? "pause" : "play"} aria-label={playing ? "暂停" : "播放"} className="play-button" disabled={previewSessionActive || playbackPending} onClick={onTogglePlayback}><span className="legacy-glyph">{playing ? "Ⅱ" : "▶"}</span></Button>
              <PreviewPlayButton
                previewSessionActive={previewSessionActive}
                previewDisabled={previewDisabled}
                onPreviewPressStart={onPreviewPressStart}
                onPreviewPressEnd={onPreviewPressEnd}
                onPreviewPressCancel={onPreviewPressCancel}
              />
            </>
          </ProfileBoundary>
          <ProfileBoundary id="time-readout">
            <CurrentTimeField onSeek={onSeek} />
          </ProfileBoundary>
          <ProfileBoundary id="toolbar-static">
            <>
              <PlaybackRateControl />
              <div className="resource-controls" role="group" aria-label="工程资源">
                <Button compact variant="quiet" icon="music" className={audioMissing ? "resource-missing" : ""} onClick={() => desktopRuntime ? onDesktopAudio() : audioInput.current?.click()} title={audioName ?? "导入音频"}>{audioName ? audioMissing ? `重新选择音频：${audioName}` : audioName : "导入音频"}</Button>
                <input hidden ref={audioInput} type="file" accept="audio/*,.wav,.mp3,.ogg" onChange={(event) => { const file = event.target.files?.[0]; if (file) onAudioFile(file); event.currentTarget.value = ""; }} />
                <Button compact variant="quiet" icon="image" className={jacketMissing ? "resource-missing" : ""} onClick={() => desktopRuntime ? onDesktopJacket() : jacketInput.current?.click()} title={jacketName ?? "导入曲绘"}>{jacketName ? jacketMissing ? `重新选择曲绘：${jacketName}` : jacketName : "导入曲绘"}</Button>
                <input hidden ref={jacketInput} type="file" accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp" onChange={(event) => { const file = event.target.files?.[0]; if (file) onJacketFile(file); event.currentTarget.value = ""; }} />
              </div>
            </>
          </ProfileBoundary>
        </div>
        <ProfileBoundary id="toolbar-static">
          <>
            <div className="toolbar-spacer" />
            <div className="project-identity">
              <span className={`project-state-dot ${dirty ? "dirty" : "saved"}`} aria-hidden="true" />
              <div className="project-title" title={bundle.manifest.metadata.title}>{bundle.manifest.metadata.title || "未命名工程"}</div>
            </div>
            <Button
              compact
              variant="quiet"
              icon="view"
              className="focus-exit-button"
              aria-label="退出沉浸模式"
              aria-pressed={workspaceMode === "focus"}
              title="退出沉浸模式 (F10)"
              onClick={onToggleWorkspaceMode}
            >
              退出沉浸
            </Button>
            <Button compact variant="quiet" icon="info" aria-label="关于" title="关于 In Falsus Chart Studio" onClick={onAbout} />
          </>
        </ProfileBoundary>
      </div>
      <div className="topbar-secondary">
        <ProfileBoundary id="toolbar-static">
          <nav ref={difficultyTabsRef} className="difficulty-tabs" aria-label="难度" role="tablist">
            {difficulties.map((difficulty, index) => <button type="button" role="tab" id={`difficulty-tab-${difficulty}`} aria-controls="chart-editor-panel" key={difficulty} className={difficulty === activeDifficulty ? "active" : ""} aria-selected={difficulty === activeDifficulty} tabIndex={difficulty === activeDifficulty ? 0 : -1} onKeyDown={(event) => onDifficultyTabKeyDown(event, index)} onClick={() => activateDifficultyTab(difficulty)}>{DIFFICULTY_LABELS[difficulty]}</button>)}
            {difficulties.length < DIFFICULTIES.length && <button type="button" className="difficulty-add" onClick={onAddDifficulty}>＋ 添加难度</button>}
            {difficulties.length > 1 && <button type="button" className="difficulty-remove" onClick={onRemoveDifficulty}>移除当前</button>}
          </nav>
        </ProfileBoundary>
        <ProfileBoundary id="toolbar-static">
          <div className="secondary-controls">
            <label>分音<select value={state.snapSubdivision} onChange={(event) => state.setSnapSubdivision(Number(event.target.value))}>{SNAP_SUBDIVISIONS.map((subdivision) => <option key={subdivision} value={subdivision}>{snapSubdivisionLabel(subdivision)}</option>)}</select></label>
            <label className="toggle-label"><input type="checkbox" checked={state.snapEnabled} onChange={(event) => state.setSnapEnabled(event.target.checked)} />吸附</label>
            <label title="SKY 中心和宽度的水平吸附分母">水平分母<select aria-label="水平分母" value={state.skySnapDenominator} onChange={(event) => state.setSkySnapDenominator(Number(event.target.value))}>{SKY_HORIZONTAL_DENOMINATORS.map((denominator) => <option key={denominator} value={denominator}>{denominator}</option>)}</select></label>
            <label className="toggle-label" title="开启后吸附 SKY 中心和宽度，并显示 SKY 水平辅助线"><input type="checkbox" aria-label="水平对齐" checked={state.skySnapEnabled} onChange={(event) => state.setSkySnapEnabled(event.target.checked)} />水平对齐</label>
            <label className="track-speed-control">谱面流速<input className="range" type="range" min={0.5} max={10} step={0.1} value={state.trackSpeed} onChange={(event) => state.setTrackSpeed(Number(event.target.value))} /><span>{state.trackSpeed.toFixed(1)}</span></label>
            <div className="grid-toggle-group" role="group" aria-label="平面网格">
              <Button compact className={`grid-toggle ground ${state.showGroundGrid ? "active" : ""}`} aria-pressed={state.showGroundGrid} title={state.showGroundGrid ? "隐藏 GROUND 分音网格" : "显示 GROUND 分音网格"} onClick={() => state.setShowGroundGrid(!state.showGroundGrid)}>GROUND 网格</Button>
              <Button compact className={`grid-toggle sky ${state.showSkyGrid ? "active" : ""}`} aria-pressed={state.showSkyGrid} title={state.showSkyGrid ? "隐藏 SKY 分音网格" : "显示 SKY 分音网格"} onClick={() => state.setShowSkyGrid(!state.showSkyGrid)}>SKY 网格</Button>
            </div>
            <Button
              compact
              variant="quiet"
              icon="view"
              className="workspace-mode-toggle"
              aria-label="进入沉浸模式"
              aria-pressed={workspaceMode === "focus"}
              title="进入沉浸模式 (F10)"
              onClick={onToggleWorkspaceMode}
            >
              沉浸模式 <kbd>F10</kbd>
            </Button>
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
