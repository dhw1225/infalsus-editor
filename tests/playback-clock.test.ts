import { describe, expect, it } from "vitest";
import {
  loopedChartTime,
  normalizePlaybackStart,
  normalizeTransportLoopRange,
  PlaybackClock,
} from "../src/audio/PlaybackClock";

describe("PlaybackClock", () => {
  it("derives chart time from the Web Audio anchor and playback rate", () => {
    const clock = new PlaybackClock();
    clock.setPlaybackRate(1.5);
    clock.start(10, 250_000);
    expect(clock.rawCurrentTimeUs(10.5)).toBe(1_000_000);
    expect(clock.currentTimeUs(10.5)).toBe(1_000_000);
    clock.pauseAt(clock.currentTimeUs(10.5));
    expect(clock.currentTimeUs(99)).toBe(1_000_000);
  });

  it("normalizes looped time without affecting preroll before the loop tail", () => {
    const loop = { startUs: 100_000, endUs: 300_000 };
    expect(loopedChartTime(50_000, loop)).toBe(50_000);
    expect(loopedChartTime(300_000, loop)).toBe(100_000);
    expect(loopedChartTime(550_000, loop)).toBe(150_000);
    expect(normalizePlaybackStart(550_000, loop)).toBe(150_000);
  });

  it("clamps audio loops while retaining the silent-chart preroll domain", () => {
    expect(normalizeTransportLoopRange({ startUs: -100_000, endUs: 300_000 }, 200_000))
      .toEqual({ startUs: 0, endUs: 200_000 });
    expect(normalizeTransportLoopRange({ startUs: -6_000_000, endUs: -4_000_000 }))
      .toEqual({ startUs: -5_000_000, endUs: -4_000_000 });
    expect(normalizeTransportLoopRange({ startUs: 10, endUs: 1_000 }, 1_000_000))
      .toBeUndefined();
  });

  it("caps non-looping audio time but leaves silent preview unbounded", () => {
    const clock = new PlaybackClock();
    clock.start(0, 0);
    expect(clock.currentTimeUs(2, 1_000_000)).toBe(1_000_000);
    expect(clock.currentTimeUs(2)).toBe(2_000_000);
  });
});
