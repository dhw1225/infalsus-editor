import { formatMilliseconds } from "./timing";
import type { ChartV1, ScrollSpeedEvent } from "./types";

export const TRACK_SPEED_MIN = 0.5;
export const TRACK_SPEED_MAX = 10;
export const TRACK_SPEED_STEP = 0.1;
export const DEFAULT_TRACK_SPEED = 2;

/**
 * Visual chart-time span represented by the complete track at speed 1.0.
 * The reference game uses 3.333333334 seconds when positioning track objects.
 */
export const TRACK_VISUAL_LENGTH_US = 3_333_333.334;

interface VisualSpeedPoint {
  timeUs: number;
  multiplier: number;
}

export function normalizeTrackSpeed(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_TRACK_SPEED;
  const clamped = Math.min(TRACK_SPEED_MAX, Math.max(TRACK_SPEED_MIN, value));
  return Math.round(clamped * 10) / 10;
}

function speedPoints(chart: ChartV1): VisualSpeedPoint[] {
  const ordered = chart.events
    .map((event, index) => ({ event, index }))
    .filter((item): item is { event: ScrollSpeedEvent; index: number } => (
      item.event.type === "scroll-speed"
    ))
    .sort((left, right) => left.event.timeUs - right.event.timeUs || left.index - right.index);

  const points: VisualSpeedPoint[] = [];
  for (const { event } of ordered) {
    if (event.multiplierMicro <= 0) {
      throw new Error(`流速倍率必须大于 0（${formatMilliseconds(event.timeUs)}：${event.multiplierMicro / 1_000_000}）`);
    }
    const point = {
      timeUs: event.timeUs,
      multiplier: event.multiplierMicro / 1_000_000,
    };
    if (points.at(-1)?.timeUs === point.timeUs) points[points.length - 1] = point;
    else points.push(point);
  }
  return points;
}

export class VisualTimingMap {
  readonly points: readonly VisualSpeedPoint[];

  constructor(chart: ChartV1) {
    this.points = speedPoints(chart);
  }

  multiplierAt(timeUs: number): number {
    let multiplier = 1;
    for (const point of this.points) {
      if (point.timeUs > timeUs) break;
      multiplier = point.multiplier;
    }
    return multiplier;
  }

  visualDeltaUs(fromUs: number, toUs: number): number {
    if (fromUs === toUs) return 0;
    if (toUs < fromUs) return -this.visualDeltaUs(toUs, fromUs);

    let cursor = fromUs;
    let multiplier = this.multiplierAt(fromUs);
    let distance = 0;
    for (const point of this.points) {
      if (point.timeUs <= fromUs) continue;
      if (point.timeUs >= toUs) break;
      distance += (point.timeUs - cursor) * multiplier;
      cursor = point.timeUs;
      multiplier = point.multiplier;
    }
    return distance + (toUs - cursor) * multiplier;
  }

  depthAt(timeUs: number, originUs: number, trackSpeed: number): number {
    return (
      this.visualDeltaUs(originUs, timeUs)
      * normalizeTrackSpeed(trackSpeed)
      / TRACK_VISUAL_LENGTH_US
    );
  }

  timeAtDepth(originUs: number, depth: number, trackSpeed: number): number {
    if (!Number.isFinite(depth) || depth === 0) return Math.round(originUs);
    const target = depth * TRACK_VISUAL_LENGTH_US / normalizeTrackSpeed(trackSpeed);
    let low = originUs;
    let high = originUs;
    let step = 1_000_000;

    if (target > 0) {
      high += step;
      while (this.visualDeltaUs(originUs, high) < target) {
        low = high;
        step *= 2;
        high += step;
      }
    } else {
      low -= step;
      while (this.visualDeltaUs(originUs, low) > target) {
        high = low;
        step *= 2;
        low -= step;
      }
    }

    for (let index = 0; index < 64; index += 1) {
      const mid = (low + high) / 2;
      if (this.visualDeltaUs(originUs, mid) < target) low = mid;
      else high = mid;
    }
    return Math.round((low + high) / 2);
  }
}
