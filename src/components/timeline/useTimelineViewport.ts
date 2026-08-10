import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  normalizeTimelineView,
  timelineContentBounds,
  zoomTimelineView,
  TIMELINE_MIN_TIME_US,
  type ChartV1,
  type TimelineView,
} from "../../core";
import type { WaveformData } from "../../audio/waveform";
import { playbackPositionUs } from "../../store/playbackPositionStore";

interface UseTimelineViewportOptions {
  chart: ChartV1;
  waveform: WaveformData;
  durationUs: number;
  timelineCollapsed: boolean;
  timelineView?: TimelineView;
  setTimelineView: (view?: TimelineView) => void;
}

export function useTimelineViewport({
  chart,
  waveform,
  durationUs,
  timelineCollapsed,
  timelineView,
  setTimelineView,
}: UseTimelineViewportOptions) {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const autoFollowingRef = useRef(false);
  const waveformIdentityRef = useRef(waveform);
  const [surfaceWidth, setSurfaceWidth] = useState(1);
  const contentBounds = useMemo(
    () => timelineContentBounds(chart, durationUs),
    [chart, durationUs],
  );
  const navigationBounds = useMemo(() => ({
    startUs: TIMELINE_MIN_TIME_US,
    endUs: contentBounds.endUs,
  }), [contentBounds.endUs]);
  const view = useMemo(
    () => normalizeTimelineView(timelineView ?? contentBounds, navigationBounds),
    [contentBounds, navigationBounds, timelineView],
  );

  useEffect(() => {
    if (!timelineView) setTimelineView(contentBounds);
  }, [contentBounds, setTimelineView, timelineView]);

  useEffect(() => {
    if (waveformIdentityRef.current === waveform) return;
    waveformIdentityRef.current = waveform;
    autoFollowingRef.current = false;
    setTimelineView(contentBounds);
  }, [contentBounds, setTimelineView, waveform]);

  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    const observer = new ResizeObserver(() => setSurfaceWidth(Math.max(1, surface.clientWidth)));
    observer.observe(surface);
    setSurfaceWidth(Math.max(1, surface.clientWidth));
    return () => observer.disconnect();
  }, [timelineCollapsed]);

  const updateAutoFollow = useCallback((currentTimeUs: number, playing: boolean) => {
    if (!playing) {
      autoFollowingRef.current = false;
      return;
    }
    const span = view.endUs - view.startUs;
    const ratio = (currentTimeUs - view.startUs) / Math.max(1, span);
    if (ratio >= 0.8 || ratio < 0) autoFollowingRef.current = true;
    if (!autoFollowingRef.current) return;
    setTimelineView(normalizeTimelineView({
      startUs: currentTimeUs - span * 0.7,
      endUs: currentTimeUs + span * 0.3,
    }, navigationBounds));
  }, [navigationBounds, setTimelineView, view.endUs, view.startUs]);

  const stopAutoFollow = useCallback(() => {
    autoFollowingRef.current = false;
  }, []);

  const centerOn = useCallback((timeUs: number) => {
    const span = view.endUs - view.startUs;
    stopAutoFollow();
    setTimelineView(normalizeTimelineView({
      startUs: timeUs - span / 2,
      endUs: timeUs + span / 2,
    }, navigationBounds));
  }, [navigationBounds, setTimelineView, stopAutoFollow, view.endUs, view.startUs]);

  const zoomAt = useCallback((factor: number, anchorUs = playbackPositionUs()) => {
    stopAutoFollow();
    setTimelineView(zoomTimelineView(view, anchorUs, factor, navigationBounds));
  }, [navigationBounds, setTimelineView, stopAutoFollow, view]);

  const fitTimeline = useCallback(() => {
    stopAutoFollow();
    setTimelineView(contentBounds);
  }, [contentBounds, setTimelineView, stopAutoFollow]);

  return {
    centerOn,
    contentBounds,
    fitTimeline,
    navigationBounds,
    stopAutoFollow,
    surfaceRef,
    surfaceWidth,
    updateAutoFollow,
    view,
    zoomAt,
  };
}
