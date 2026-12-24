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
import { observePixelRatio } from "../../ui/observePixelRatio";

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
  const [surface, setSurface] = useState({ width: 1, height: 1, dpr: 1 });
  const contentBounds = useMemo(
    () => timelineContentBounds(chart, durationUs),
    [chart, durationUs],
  );
  const navigationBounds = useMemo(() => ({
    startUs: TIMELINE_MIN_TIME_US,
    endUs: contentBounds.endUs,
  }), [contentBounds.endUs]);
  // An absent view means Fit. Keep fitting as content changes, until a pan,
  // zoom, seek-to-object or playback follow explicitly establishes a window.
  const view = useMemo(
    () => normalizeTimelineView(timelineView ?? contentBounds, navigationBounds),
    [contentBounds, navigationBounds, timelineView],
  );

  useEffect(() => {
    if (waveformIdentityRef.current === waveform) return;
    waveformIdentityRef.current = waveform;
    autoFollowingRef.current = false;
    setTimelineView(undefined);
  }, [setTimelineView, waveform]);

  useEffect(() => {
    const element = surfaceRef.current;
    if (!element) return;
    const measure = () => {
      const width = Math.max(1, element.clientWidth);
      const height = Math.max(1, element.clientHeight);
      const dpr = window.devicePixelRatio;
      setSurface((last) => last.width === width && last.height === height && last.dpr === dpr
        ? last : { width, height, dpr });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    // React's wheel listener is passive. Keep Ctrl+wheel on the timeline
    // from zooming the webview while the React handler changes the time span.
    const preventPageZoom = (event: WheelEvent) => event.preventDefault();
    element.addEventListener("wheel", preventPageZoom, { passive: false });
    const stopObservingRatio = observePixelRatio(measure);
    measure();
    return () => {
      observer.disconnect();
      element.removeEventListener("wheel", preventPageZoom);
      stopObservingRatio();
    };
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
    setTimelineView(undefined);
  }, [setTimelineView, stopAutoFollow]);

  return {
    centerOn,
    contentBounds,
    fitTimeline,
    navigationBounds,
    stopAutoFollow,
    surfaceRef,
    surfaceWidth: surface.width,
    surfaceHeight: surface.height,
    devicePixelRatio: surface.dpr,
    updateAutoFollow,
    view,
    zoomAt,
  };
}
