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
    />
  );
}

export function TimelineOverlay({
  surfaceWidth,
  playing,
  hovered,
  view,
}: TimelineOverlayProps) {
  const markerX = hovered ? timelineXAtTime(hovered.startUs, view, surfaceWidth) : 0;
  return (
    <>
      <ProfileBoundary id="timeline-playhead">
        <TimelinePlayhead surfaceWidth={surfaceWidth} playing={playing} view={view} />
      </ProfileBoundary>
      {hovered && (
        <div
          className="timeline-tooltip"
          style={markerX > surfaceWidth / 2
            ? { right: surfaceWidth - markerX + 7 }
            : { left: Math.max(6, markerX + 7) }}
        >
          {timelineObjectLabel(hovered.kind)} · {formatTimelineClock(hovered.startUs)}
        </div>
      )}
    </>
  );
}
