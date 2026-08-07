import type { ChangeEvent, KeyboardEvent } from "react";
import {
  formatMilliseconds,
  microsecondsToMilliseconds,
  millisecondsToMicroseconds,
} from "../core";

export function clampTimelineTimeUs(currentTimeUs: number, durationUs: number): number {
  if (!Number.isFinite(durationUs) || durationUs <= 0) return 0;
  if (!Number.isFinite(currentTimeUs)) return 0;
  return Math.min(durationUs, Math.max(0, currentTimeUs));
}

interface TimelineScrubberProps {
  currentTimeUs: number;
  durationUs: number;
  onScrubStart: () => void;
  onSeek: (timeUs: number) => void;
}

export function TimelineScrubber({
  currentTimeUs,
  durationUs,
  onScrubStart,
  onSeek,
}: TimelineScrubberProps) {
  if (!Number.isFinite(durationUs) || durationUs <= 0) return null;
  const clampedTimeUs = clampTimelineTimeUs(currentTimeUs, durationUs);
  const displayTimeUs = Math.min(
    durationUs,
    millisecondsToMicroseconds(microsecondsToMilliseconds(clampedTimeUs)),
  );
  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    onSeek(millisecondsToMicroseconds(microsecondsToMilliseconds(event.currentTarget.valueAsNumber)));
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (["ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"].includes(event.key)) {
      onScrubStart();
    }
  };

  return (
    <div className="timeline-scrubber" data-testid="timeline-scrubber">
      <span className="timeline-label">{formatMilliseconds(0)}</span>
      <input
        type="range"
        min={0}
        max={durationUs}
        step={1_000}
        value={displayTimeUs}
        aria-label="音频时间轴"
        onPointerDown={onScrubStart}
        onKeyDown={handleKeyDown}
        onChange={handleChange}
      />
      <span className="timeline-label">{formatMilliseconds(durationUs)}</span>
    </div>
  );
}
