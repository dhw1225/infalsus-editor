import { Button } from "../../ui/Button";
import { Panel } from "../../ui/Panel";
import { useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import {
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
  tapEstimate?: number;
  onTapTempo: () => void;
  onApplyTapTempo: () => void;
  onResetTapTempo: () => void;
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
  tapEstimate,
  onTapTempo, onApplyTapTempo, onResetTapTempo,
  transientTimesUs,
  waveformAvailable,
  onPause,
  onSeek,
  onCenter,
  onActiveTransient,
}: TimelineTimingToolsProps) {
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
    waveformGain: editor.waveformGain,
  })));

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
    <div className="timeline-timing-tools" role="toolbar" aria-orientation="vertical" aria-label="定时工具">
      <Panel className="timeline-tap-tempo-group" title="测量节拍" role="group" aria-label="Tap Tempo 定时">
        <div className="timing-row">
          <Button className="tap-tempo-button" icon="tempo" onClick={onTapTempo}>Tap Tempo</Button>
          <output aria-label="Tap Tempo 估算">{tapEstimate === undefined ? "— BPM" : `${tapEstimate.toFixed(2)} BPM`}</output>
        </div>
        <div className="timing-pair">
          <Button compact disabled={tapEstimate === undefined} onClick={onApplyTapTempo}>应用</Button>
          <Button compact variant="quiet" onClick={onResetTapTempo}>重置</Button>
        </div>
      </Panel>
      <Panel title="BPM 变化" className="bpm-group">
        <div className="timing-row">
          <CurrentBpmControl chart={chart} onPause={onPause} />
          <Button icon="new" compact onClick={() => mutate(() => state.insertTempoEventAtCurrentTime(tapEstimate))}>插入变化</Button>
        </div>
        <div className="timing-steps">
          {[-0.1, -0.01, 0.01, 0.1].map((delta) => (
            <Button compact key={delta} onClick={() => mutate(() => state.nudgeCurrentBpm(delta))}>
              {delta > 0 ? "+" : ""}{delta}
            </Button>
          ))}
        </div>
      </Panel>
      <Panel title="起拍偏移" className="beat-zero-group">
        <div className="timing-row">
          <span className="timing-value" title={`${chart.baseTiming.offsetUs} µs`}>Beat 0 {(chart.baseTiming.offsetUs / 1_000).toFixed(3)} ms</span>
          <Button compact className="timeline-beat-zero" onClick={() => mutate(() => state.alignBeatZeroToCurrentTime())}>设为第 1 拍</Button>
        </div>
        <div className="timing-steps">
          {[-10, -1, 1, 10].map((delta) => (
            <Button compact key={delta} onClick={() => mutate(() => state.nudgeBeatZero(delta * 1_000))}>
              {delta > 0 ? "+" : "−"}{Math.abs(delta)} ms
            </Button>
          ))}
        </div>
        <div className="timing-pair">
          <Button compact onClick={() => mutate(() => state.nudgeBeatZeroSubdivision(-1))}>−分音</Button>
          <Button compact onClick={() => mutate(() => state.nudgeBeatZeroSubdivision(1))}>+分音</Button>
        </div>
      </Panel>
      <Panel title="波形与瞬态" className="transient-group">
        <div className="timing-row">
          <div className="transient-nav">
            <Button compact icon="left" tip="上一个音频瞬态" aria-label="上一个音频瞬态"
              disabled={previousTransient === undefined} onClick={() => navigateTransient(previousTransient)} />
            <span>{transientTimesUs.length} 个</span>
            <Button compact icon="right" tip="下一个音频瞬态" aria-label="下一个音频瞬态"
              disabled={nextTransient === undefined} onClick={() => navigateTransient(nextTransient)} />
          </div>
          <label>增益<select aria-label="波形显示增益" value={state.waveformGain} disabled={!waveformAvailable}
            onChange={(event) => state.setWaveformGain(Number(event.target.value))}>
            {WAVEFORM_GAINS.map((gain) => <option key={gain} value={gain}>{gain}×</option>)}
          </select></label>
        </div>
        {!waveformAvailable && <p className="help-text">导入音频后可在相邻瞬态间跳转。</p>}
      </Panel>
      <Panel className="metronome-group">
        <Button compact icon="tempo" aria-pressed={state.metronomeEnabled}
          onClick={() => state.setMetronomeEnabled(!state.metronomeEnabled)}>节拍器</Button>
        <label>
          <input type="range" min={0} max={1} step={0.01} aria-label="节拍器音量" value={state.metronomeVolume}
            onChange={(event) => state.setMetronomeVolume(Number(event.target.value))} />
          <output>{Math.round(state.metronomeVolume * 100)}%</output>
        </label>
      </Panel>
      <Panel className="event-focus-group" title="事件显示" role="group" aria-label="BPM 和流速事件聚焦">
        <div className="timing-steps">
          {EVENT_FOCUS_OPTIONS.map(({ label, value }) => (
            <Button key={value} compact aria-label={label} aria-pressed={state.controlEventFocus === value}
              onClick={() => state.setControlEventFocus(value)}>{label.replace("事件", "")}</Button>
          ))}
        </div>
      </Panel>
    </div>
  );
}
