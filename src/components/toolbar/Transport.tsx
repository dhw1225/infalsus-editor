import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { parsePlaybackRateInput } from "../../core";
import { useEditorStore } from "../../store/editorStore";
import { usePlaybackPositionStore } from "../../store/playbackPositionStore";
import { ProfileBoundary } from "../../performance/performanceProbe";
import { Button } from "../../ui/Button";

const COMMON_PLAYBACK_RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2] as const;

export interface TransportProps {
  onTogglePlayback: () => void;
  previewSessionActive: boolean;
  previewDisabled: boolean;
  playbackPending: boolean;
  onPreviewPressStart: () => void;
  onPreviewPressEnd: () => void;
  onPreviewPressCancel: () => void;
  onSeek: (timeUs: number) => void;
}

function PlaybackRateControl() {
  const playbackRate = useEditorStore((state) => state.playbackRate);
  const setPlaybackRate = useEditorStore((state) => state.setPlaybackRate);
  const setStatusMessage = useEditorStore((state) => state.setStatusMessage);
  const [draft, setDraft] = useState(playbackRate.toFixed(2));
  const [editing, setEditing] = useState(false);
  const cancelled = useRef(false);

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
    if (cancelled.current) {
      cancelled.current = false;
      return;
    }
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
    <div className="playback-rate-field" data-tip="播放倍率" data-detail="调节音频播放速度，输入 0.01–9.99 或选择常用倍率">
      <span className="rate-caption" aria-hidden="true">倍率</span>
      <input
        aria-label="播放倍率"
        inputMode="decimal"
        value={draft}
        onFocus={() => setEditing(true)}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key === "Escape") {
            event.preventDefault();
            cancelled.current = true;
            setEditing(false);
            setDraft(playbackRate.toFixed(2));
            event.currentTarget.blur();
          }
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
    </div>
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
    <label className="time-field" data-tip="当前时间（秒）" data-detail="输入时间并按 Enter 定位，Escape 取消">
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
      icon="preview"
      className={"preview-play-button " + (previewSessionActive ? "active" : "")}
      aria-label={label}
      aria-pressed={previewSessionActive}
      disabled={previewDisabled && !previewSessionActive}
      tip={label}
      data-detail="按住 250 ms 开始试听，松开返回原位"
      shortcut="按住 Enter"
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
      长按预览
    </Button>
  );
}

export function Transport({
  onTogglePlayback, playbackPending, onSeek, ...preview
}: TransportProps) {
  const playing = useEditorStore((state) => state.playing);
  const status = preview.previewSessionActive ? "预览" : playbackPending ? "准备中" : playing ? "播放中" : "已暂停";
  return (
    <div className="transport" role="group" aria-label="播放控制" data-playing={playing}>
      <ProfileBoundary id="toolbar-static">
        <Button
          variant="primary"
          icon={playing ? "pause" : "play"}
          aria-label={playing ? "暂停" : "播放"}
          tip={playing ? "暂停" : "播放"}
          shortcut="Space"
          className="play-button"
          disabled={preview.previewSessionActive || playbackPending}
          onClick={onTogglePlayback}
        >
          <span className="sr-only">{playing ? "Ⅱ" : "▶"}</span>
        </Button>
        <PreviewPlayButton {...preview} />
      </ProfileBoundary>
      <div className="transport-clock">
        <span className="transport-state">{status}</span>
        <ProfileBoundary id="time-readout"><CurrentTimeField onSeek={onSeek} /></ProfileBoundary>
      </div>
      <ProfileBoundary id="toolbar-static"><PlaybackRateControl /></ProfileBoundary>
    </div>
  );
}
