import { formatTimelineClock } from "./timelineGeometry";
import { usePlaybackPositionStore } from "../../store/playbackPositionStore";
import { ProfileBoundary } from "../../performance/performanceProbe";

interface TimelineControlsProps {
  collapsed: boolean;
  playing: boolean;
  tapEstimate?: number;
  loopEnabled: boolean;
  hasLoopRange: boolean;
  timingToolsExpanded: boolean;
  onToggleCollapsed: () => void;
  onNavigate: (direction: -1 | 1) => void;
  onTapTempo: () => void;
  onApplyTapTempo: () => void;
  onResetTapTempo: () => void;
  onCenter: () => void;
  onFit: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onToggleTimingTools: () => void;
  onToggleLoop: () => void;
  onClearLoop: () => void;
}

function TimelineClock({ playing }: { playing: boolean }) {
  const currentTimeUs = usePlaybackPositionStore((state) => state.currentTimeUs);
  return (
    <span className={`timeline-clock ${playing ? "playing" : ""}`}>
      {playing ? "▶" : "◆"} {formatTimelineClock(currentTimeUs)}
    </span>
  );
}

export function TimelineControls({
  collapsed,
  playing,
  tapEstimate,
  loopEnabled,
  hasLoopRange,
  timingToolsExpanded,
  onToggleCollapsed,
  onNavigate,
  onTapTempo,
  onApplyTapTempo,
  onResetTapTempo,
  onCenter,
  onFit,
  onZoomIn,
  onZoomOut,
  onToggleTimingTools,
  onToggleLoop,
  onClearLoop,
}: TimelineControlsProps) {
  return (
    <div className="timeline-controls">
      <button
        type="button"
        className="timeline-collapse"
        aria-label={collapsed ? "展开时间轴" : "折叠时间轴"}
        title={collapsed ? "展开时间轴" : "折叠时间轴"}
        onClick={onToggleCollapsed}
      >
        {collapsed ? "⌄" : "⌃"}
      </button>
      <button type="button" aria-label="上一个对象" title="上一个对象" onClick={() => onNavigate(-1)}>‹</button>
      <button type="button" aria-label="下一个对象" title="下一个对象" onClick={() => onNavigate(1)}>›</button>
      <ProfileBoundary id="time-readout">
        <TimelineClock playing={playing} />
      </ProfileBoundary>
      <div className="timeline-tap-tempo-group" role="group" aria-label="Tap Tempo 定时">
        <button
          type="button"
          className="tap-tempo-button"
          title="记录 Tap Tempo"
          onClick={onTapTempo}
        >
          Tap Tempo
        </button>
        <output aria-label="Tap Tempo 估算">
          {tapEstimate === undefined ? "— BPM" : `${tapEstimate.toFixed(2)} BPM`}
        </output>
        <button type="button" disabled={tapEstimate === undefined} onClick={onApplyTapTempo}>应用</button>
        <button type="button" onClick={onResetTapTempo}>重置</button>
      </div>
      <button type="button" aria-label="当前时间居中" title="当前时间居中" onClick={onCenter}>◎<span>居中</span></button>
      <button type="button" aria-label="适应完整时间轴" title="适应完整时间轴" onClick={onFit}>↔<span>适应</span></button>
      <button
        type="button"
        className="timeline-zoom-button"
        aria-label="放大时间轴"
        title="放大时间轴（滚轮向上）"
        onClick={onZoomIn}
      >
        ＋
      </button>
      <button
        type="button"
        className="timeline-zoom-button"
        aria-label="缩小时间轴"
        title="缩小时间轴（滚轮向下）"
        onClick={onZoomOut}
      >
        −
      </button>
      <span className="timeline-control-separator" />
      <button
        type="button"
        className={timingToolsExpanded ? "active" : ""}
        aria-pressed={timingToolsExpanded}
        aria-label="定时工具"
        title={timingToolsExpanded ? "收起定时工具" : "展开定时工具"}
        onClick={onToggleTimingTools}
      >
        ♩<span>定时</span>
      </button>
      <button
        type="button"
        className={`timeline-loop-toggle ${loopEnabled ? "active" : ""}`}
        aria-pressed={loopEnabled}
        aria-label="循环播放"
        title="循环播放"
        onClick={onToggleLoop}
      >
        ⟲<span>循环</span>
      </button>
      {hasLoopRange && (
        <button
          type="button"
          className="timeline-loop-clear"
          aria-label="清除循环范围"
          title="清除循环范围"
          onClick={onClearLoop}
        >
          ×
        </button>
      )}
    </div>
  );
}
