import { Button } from "../../ui/Button";
import { formatTimelineClock } from "./timelineGeometry";
import { usePlaybackPositionStore } from "../../store/playbackPositionStore";
import { ProfileBoundary } from "../../performance/performanceProbe";

interface TimelineControlsProps {
  collapsed: boolean;
  playing: boolean;
  focus: boolean;
  waveformAvailable: boolean;
  loopEnabled: boolean;
  hasLoopRange: boolean;
  timingToolsExpanded: boolean;
  onToggleCollapsed: () => void;
  onNavigate: (direction: -1 | 1) => void;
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
      {formatTimelineClock(currentTimeUs)}
    </span>
  );
}

export function TimelineControls({
  collapsed,
  playing,
  focus,
  waveformAvailable,
  loopEnabled,
  hasLoopRange,
  timingToolsExpanded,
  onToggleCollapsed,
  onNavigate,
  onCenter,
  onFit,
  onZoomIn,
  onZoomOut,
  onToggleTimingTools,
  onToggleLoop,
  onClearLoop,
}: TimelineControlsProps) {
  const collapseLabel = collapsed ? "展开时间轴" : "折叠时间轴";
  return (
    <div className="timeline-controls" role="group" aria-label="时间轴控制">
      {!focus && (
        <Button compact variant="quiet" icon={collapsed ? "up" : "down"} className="timeline-collapse"
          aria-label={collapseLabel} tip={collapseLabel} aria-expanded={!collapsed} onClick={onToggleCollapsed}>
          时间轴
        </Button>
      )}
      <Button compact variant="quiet" icon="previous" aria-label="上一个对象" tip="上一个对象" onClick={() => onNavigate(-1)} />
      <Button compact variant="quiet" icon="next" aria-label="下一个对象" tip="下一个对象" onClick={() => onNavigate(1)} />
      <ProfileBoundary id="time-readout"><TimelineClock playing={playing} /></ProfileBoundary>
      <span className="tool-divider" />
      <Button compact variant="quiet" icon="center" aria-label="当前时间居中" tip="当前时间居中" onClick={onCenter}>居中</Button>
      <Button compact variant="quiet" icon="fit" aria-label="适应完整时间轴" tip="适应完整时间轴" onClick={onFit}>适应</Button>
      <Button compact variant="quiet" icon="zoomOut" className="timeline-zoom-button"
        aria-label="缩小时间轴" tip="缩小时间轴" onClick={onZoomOut} />
      <Button compact variant="quiet" icon="zoomIn" className="timeline-zoom-button"
        aria-label="放大时间轴" tip="放大时间轴" onClick={onZoomIn} />
      {!waveformAvailable && !collapsed && <span className="timeline-no-audio">导入音频后显示波形</span>}
      <div className="timeline-tail">
        <Button compact variant="quiet" icon="loop" className="timeline-loop-toggle" aria-pressed={loopEnabled}
          aria-label="循环播放" tip="循环播放" data-detail="在时间标尺上拖动设置范围，按住 Alt 可临时关闭吸附" onClick={onToggleLoop}>
          循环
        </Button>
        {hasLoopRange && (
          <Button compact variant="quiet" icon="close" className="timeline-loop-clear" aria-label="清除循环范围"
            tip="清除循环范围" onClick={onClearLoop} />
        )}
        {!focus && (
          <Button compact variant="quiet" icon="timing" className="timing-trigger"
            aria-pressed={timingToolsExpanded} aria-label="定时工具" tip={timingToolsExpanded ? "返回属性" : "打开人工定时工具"}
            onClick={onToggleTimingTools}>定时工具</Button>
        )}
      </div>
    </div>
  );
}
