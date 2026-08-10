import {
  timelineObjectLabel,
  timelineXAtTime,
  type TimelineObject,
  type TimelineView,
} from "../../core";
import { formatTimelineClock } from "./timelineGeometry";

interface TimelineOverlayProps {
  waveformAvailable: boolean;
  playheadX: number;
  surfaceWidth: number;
  playing: boolean;
  hovered?: TimelineObject;
  view: TimelineView;
}

export function TimelineOverlay({
  waveformAvailable,
  playheadX,
  surfaceWidth,
  playing,
  hovered,
  view,
}: TimelineOverlayProps) {
  return (
    <>
      {!waveformAvailable && (
        <div className="timeline-no-audio">导入音频后显示波形；谱面时间轴仍可使用</div>
      )}
      {playheadX >= 0 && playheadX <= surfaceWidth && (
        <div
          className={`timeline-playhead ${playing ? "playing" : "paused"}`}
          style={{ left: playheadX }}
          aria-hidden="true"
        >
          <span />
        </div>
      )}
      {hovered && (
        <div
          className="timeline-tooltip"
          style={{
            left: Math.max(
              6,
              Math.min(surfaceWidth - 130, timelineXAtTime(hovered.startUs, view, surfaceWidth) + 7),
            ),
          }}
        >
          {timelineObjectLabel(hovered.kind)} · {formatTimelineClock(hovered.startUs)}
        </div>
      )}
    </>
  );
}
