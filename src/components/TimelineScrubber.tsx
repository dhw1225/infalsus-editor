import type { ChangeEvent, KeyboardEvent } from "react";

export function clampTimelineTimeUs(currentTimeUs: number, durationUs: number): number {
  if (!Number.isFinite(durationUs) || durationUs <= 0) return 0;
  if (!Number.isFinite(currentTimeUs)) return 0;
  return Math.min(durationUs, Math.max(0, currentTimeUs));
}

function formatSeconds(timeUs: number): string {
  return `${(timeUs / 1_000_000).toFixed(3)}s`;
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
  const displayTimeUs = clampTimelineTimeUs(currentTimeUs, durationUs);
  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    onSeek(Math.round(event.currentTarget.valueAsNumber));
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (["ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"].includes(event.key)) {
      onScrubStart();
    }
  };

  return (
    <div className="timeline-scrubber" data-testid="timeline-scrubber">
      <span className="timeline-label">0s</span>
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
      <span className="timeline-label">{formatSeconds(durationUs)}</span>
    </div>
  );
}
