import {
  timelineObjectLabel,
  timelineXAtTime,
  type TimelineObject,
  type TimelineView,
} from "../../core";
import { usePlaybackPositionStore } from "../../store/playbackPositionStore";
import { ProfileBoundary } from "../../performance/performanceProbe";
import { formatTimelineClock } from "./timelineGeometry";

interface TimelineOverlayProps {
  waveformAvailable: boolean;
  surfaceWidth: number;
  playing: boolean;
  hovered?: TimelineObject;
  view: TimelineView;
}

function TimelinePlayhead({
  surfaceWidth,
  playing,
  view,
}: Pick<TimelineOverlayProps, "surfaceWidth" | "playing" | "view">) {
  const currentTimeUs = usePlaybackPositionStore((state) => state.currentTimeUs);
  const playheadX = timelineXAtTime(currentTimeUs, view, surfaceWidth);
  if (playheadX < 0 || playheadX > surfaceWidth) return null;
  return (
    <div
      className={`timeline-playhead ${playing ? "playing" : "paused"}`}
      style={{ left: playheadX }}
      aria-hidden="true"
    >
      <span />
    </div>
  );
}

export function TimelineOverlay({
  waveformAvailable,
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
      <ProfileBoundary id="timeline-playhead">
        <TimelinePlayhead surfaceWidth={surfaceWidth} playing={playing} view={view} />
      </ProfileBoundary>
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
