import { useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  TapTempoEstimator,
  tempoSourceAt,
  type ChartV1,
  type ControlEventFocus,
} from "../../core";
import { adjacentTransientIndex } from "../../audio/waveform";
import { useEditorStore } from "../../store/editorStore";
import {
  playbackPositionUs,
  usePlaybackPositionStore,
} from "../../store/playbackPositionStore";

const WAVEFORM_GAINS = [1, 2, 4, 8, 16] as const;
const EVENT_FOCUS_OPTIONS: Array<{ value: ControlEventFocus; label: string }> = [
  { value: "all", label: "全部事件" },
  { value: "tempo", label: "仅 BPM" },
  { value: "scroll-speed", label: "仅流速" },
  { value: "hidden", label: "隐藏事件" },
];

interface TimelineTimingToolsProps {
  chart: ChartV1;
  transientTimesUs: ArrayLike<number>;
  waveformAvailable: boolean;
  onPause: () => void;
  onSeek: (timeUs: number) => void;
  onCenter: (timeUs: number) => void;
  onActiveTransient: (timeUs?: number) => void;
}

function CurrentBpmControl({ chart, onPause }: { chart: ChartV1; onPause: () => void }) {
  const tempoSourceKey = usePlaybackPositionStore((position) => (
    tempoSourceAt(chart, position.currentTimeUs).event?.id ?? "base"
  ));
  const source = tempoSourceAt(chart, playbackPositionUs());
  const setCurrentBpm = useEditorStore((state) => state.setCurrentBpm);
  const setStatusMessage = useEditorStore((state) => state.setStatusMessage);
  const [draft, setDraft] = useState((source.bpmMicro / 1_000_000).toFixed(2));
  const [editing, setEditing] = useState(false);
  const cancelBlurCommitRef = useRef(false);

  useEffect(() => {
    if (!editing) setDraft((tempoSourceAt(chart, playbackPositionUs()).bpmMicro / 1_000_000).toFixed(2));
  }, [chart, editing, tempoSourceKey]);

  const commit = () => {
    setEditing(false);
    if (cancelBlurCommitRef.current) {
      cancelBlurCommitRef.current = false;
      return;
    }
    const bpm = Number(draft);
    if (!Number.isFinite(bpm) || bpm < 1) {
      setDraft((tempoSourceAt(chart, playbackPositionUs()).bpmMicro / 1_000_000).toFixed(2));
      setStatusMessage("BPM 必须是不小于 1 的数字");
      return;
    }
    onPause();
    setCurrentBpm(bpm);
  };

  return (
    <label className="timing-bpm-input" title={source.kind === "base" ? "基础 BPM" : `BPM 事件 ${source.event?.id.slice(0, 8)}`}>
      <span>{source.kind === "base" ? "基础" : "当前段"}</span>
      <input
        aria-label="当前 BPM"
        inputMode="decimal"
        value={draft}
        onFocus={() => setEditing(true)}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key === "Escape") {
            event.preventDefault();
            cancelBlurCommitRef.current = true;
            setEditing(false);
            setDraft((tempoSourceAt(chart, playbackPositionUs()).bpmMicro / 1_000_000).toFixed(2));
            event.currentTarget.blur();
          }
        }}
      />
    </label>
  );
}

export function TimelineTimingTools({
  chart,
  transientTimesUs,
  waveformAvailable,
  onPause,
  onSeek,
  onCenter,
  onActiveTransient,
}: TimelineTimingToolsProps) {
  const estimatorRef = useRef(new TapTempoEstimator());
  const [tapEstimate, setTapEstimate] = useState<number>();
  const previousTransient = usePlaybackPositionStore((position) => (
    adjacentTransientIndex(transientTimesUs, position.currentTimeUs, -1)
  ));
  const nextTransient = usePlaybackPositionStore((position) => (
    adjacentTransientIndex(transientTimesUs, position.currentTimeUs, 1)
  ));
  const state = useEditorStore(useShallow((editor) => ({
    alignBeatZeroToCurrentTime: editor.alignBeatZeroToCurrentTime,
    controlEventFocus: editor.controlEventFocus,
    insertTempoEventAtCurrentTime: editor.insertTempoEventAtCurrentTime,
    metronomeEnabled: editor.metronomeEnabled,
    metronomeVolume: editor.metronomeVolume,
    nudgeBeatZero: editor.nudgeBeatZero,
    nudgeBeatZeroSubdivision: editor.nudgeBeatZeroSubdivision,
    nudgeCurrentBpm: editor.nudgeCurrentBpm,
    setControlEventFocus: editor.setControlEventFocus,
    setMetronomeEnabled: editor.setMetronomeEnabled,
    setMetronomeVolume: editor.setMetronomeVolume,
    setStatusMessage: editor.setStatusMessage,
    setWaveformGain: editor.setWaveformGain,
    setCurrentBpm: editor.setCurrentBpm,
    waveformGain: editor.waveformGain,
  })));

  useEffect(() => {
    estimatorRef.current.reset();
    setTapEstimate(undefined);
  }, [chart.chartId, transientTimesUs]);

  const mutate = (action: () => unknown) => {
    onPause();
    action();
  };
  const navigateTransient = (index: number | undefined) => {
    if (index === undefined) return;
    const timeUs = Math.round(transientTimesUs[index] ?? 0);
    onPause();
    onSeek(timeUs);
    onCenter(timeUs);
    onActiveTransient(timeUs);
    state.setStatusMessage(`瞬态 ${index + 1}/${transientTimesUs.length}`);
  };

  return (
    <div className="timeline-timing-tools" role="toolbar" aria-label="定时工具">
      <div className="timing-tool-group tap-tempo-group">
        <button
          type="button"
          className="tap-tempo-button"
          onClick={() => setTapEstimate(estimatorRef.current.tap(performance.now()))}
        >Tap Tempo</button>
        <output aria-label="Tap Tempo 估算">{tapEstimate === undefined ? "— BPM" : `${tapEstimate.toFixed(2)} BPM`}</output>
        <button type="button" disabled={tapEstimate === undefined} onClick={() => mutate(() => state.setCurrentBpm(tapEstimate!))}>应用</button>
        <button type="button" onClick={() => { estimatorRef.current.reset(); setTapEstimate(undefined); }}>重置</button>
      </div>

      <div className="timing-tool-group bpm-group">
        <CurrentBpmControl chart={chart} onPause={onPause} />
        {[-0.1, -0.01, 0.01, 0.1].map((delta) => (
          <button key={delta} type="button" onClick={() => mutate(() => state.nudgeCurrentBpm(delta))}>
            {delta > 0 ? "+" : ""}{delta}
          </button>
        ))}
        <button type="button" onClick={() => mutate(() => state.insertTempoEventAtCurrentTime(tapEstimate))}>插入变化</button>
      </div>

      <div className="timing-tool-group beat-zero-group">
        <span className="timing-value" title={`${chart.baseTiming.offsetUs} µs`}>Beat 0 {(chart.baseTiming.offsetUs / 1_000).toFixed(3)} ms</span>
        <button type="button" onClick={() => mutate(() => state.nudgeBeatZeroSubdivision(-1))}>−分音</button>
        <button type="button" onClick={() => mutate(() => state.nudgeBeatZero(-10_000))}>−10 ms</button>
        <button type="button" onClick={() => mutate(() => state.nudgeBeatZero(-1_000))}>−1 ms</button>
        <button type="button" onClick={() => mutate(() => state.nudgeBeatZero(1_000))}>+1 ms</button>
        <button type="button" onClick={() => mutate(() => state.nudgeBeatZero(10_000))}>+10 ms</button>
        <button type="button" onClick={() => mutate(() => state.nudgeBeatZeroSubdivision(1))}>+分音</button>
        <button type="button" className="timeline-beat-zero" onClick={() => mutate(() => state.alignBeatZeroToCurrentTime())}>设为第 1 拍</button>
      </div>

      <div className="timing-tool-group transient-group">
        <button type="button" aria-label="上一个音频瞬态" disabled={previousTransient === undefined} onClick={() => navigateTransient(previousTransient)}>瞬态 ‹</button>
        <span>{transientTimesUs.length} 个</span>
        <button type="button" aria-label="下一个音频瞬态" disabled={nextTransient === undefined} onClick={() => navigateTransient(nextTransient)}>› 瞬态</button>
        <label>波形<select aria-label="波形显示增益" value={state.waveformGain} disabled={!waveformAvailable} onChange={(event) => state.setWaveformGain(Number(event.target.value))}>
          {WAVEFORM_GAINS.map((gain) => <option key={gain} value={gain}>{gain}×</option>)}
        </select></label>
      </div>

      <div className="timing-tool-group metronome-group">
        <button type="button" className={state.metronomeEnabled ? "active" : ""} aria-pressed={state.metronomeEnabled} onClick={() => state.setMetronomeEnabled(!state.metronomeEnabled)}>节拍器</button>
        <label>音量<input type="range" min={0} max={1} step={0.01} aria-label="节拍器音量" value={state.metronomeVolume} onChange={(event) => state.setMetronomeVolume(Number(event.target.value))} /><span>{Math.round(state.metronomeVolume * 100)}%</span></label>
      </div>

      <div className="timing-tool-group event-focus-group" role="group" aria-label="BPM 和流速事件聚焦">
        <span>事件</span>
        {EVENT_FOCUS_OPTIONS.map((option) => (
          <button key={option.value} type="button" className={state.controlEventFocus === option.value ? "active" : ""} aria-pressed={state.controlEventFocus === option.value} onClick={() => state.setControlEventFocus(option.value)}>{option.label}</button>
        ))}
      </div>
    </div>
  );
}
