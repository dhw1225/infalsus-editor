import { create } from "zustand";

interface PlaybackPositionState {
  currentTimeUs: number;
}

export const usePlaybackPositionStore = create<PlaybackPositionState>(() => ({
  currentTimeUs: 0,
}));

export function playbackPositionUs(): number {
  return usePlaybackPositionStore.getState().currentTimeUs;
}

export function setPlaybackPositionUs(timeUs: number): void {
  const currentTimeUs = Math.max(
    -5_000_000,
    Math.min(Number.MAX_SAFE_INTEGER, Math.round(Number.isFinite(timeUs) ? timeUs : 0)),
  );
  if (currentTimeUs === usePlaybackPositionStore.getState().currentTimeUs) return;
  usePlaybackPositionStore.setState({ currentTimeUs });
}
