import {
  createEmptyChart, rational, type FlickNote, type HoldNote, type NoteV1, type SkyAreaNote,
  type SkyAreaPoint, type SkyAreaSegment, type TapNote,
} from "../../src/core";
import {
  compilePlayChart, PlaySession, type KeyInput, type Motion, type PlayInput, type ReplaySettings,
} from "../../src/core/playtest";

export const T = 1_000_000;

export function tap(id = "t", laneStart = 1, laneSpan = 1, timeUs = T): TapNote {
  return { id, laneStart, laneSpan, timeUs, type: "tap" };
}
export function hold(id = "h", laneStart = 1, laneSpan = 1, durationUs = T, timeUs = T): HoldNote {
  return { ...tap(id, laneStart, laneSpan, timeUs), type: "hold", durationUs };
}
export function point(x = 500_000, width = 200_000): SkyAreaPoint {
  return { center: rational(x, T), width: rational(width, T) };
}
export function flick(id = "f", direction: FlickNote["direction"] = "right", timeUs = T, x?: number, w?: number): FlickNote {
  return { type: "flick", id, direction, timeUs, ...point(x, w) };
}
export function segment(id = "s", startUs = T, endUs = 2 * T, start = point(), end = start): SkyAreaSegment {
  return { id, startUs, endUs, start, end, leftEasing: "linear", rightEasing: "linear" };
}
export function sky(...segments: SkyAreaSegment[]): SkyAreaNote {
  return { type: "field", id: "field-" + segments[0].id, segments };
}
export function chart(...notes: NoteV1[]) {
  return { ...createEmptyChart("minimal", 120), notes };
}
export function down(timeUs = T, lane = 1, code = "K" + lane): KeyInput {
  return { timeUs, kind: "down", lane, code };
}
export function up(timeUs = T, lane = 1, code?: string): KeyInput {
  return { ...down(timeUs, lane, code), kind: "up" };
}
export function move(timeUs: number, x: number, from = 500_000): Motion {
  return { kind: "move", timeUs, x, dx: x - from };
}
export function play(notes: NoteV1[], inputs: PlayInput[] = [], options?: Parameters<typeof compilePlayChart>[1]) {
  const run = new PlaySession(compilePlayChart(chart(...notes), options));
  run.feed(inputs);
  run.finish();
  return run.state.events;
}
export const settings: ReplaySettings = {
  chartSpeed: 5, rate: 1, mode: "manual", inputOffsetUs: -22_000, visualOffsetUs: 17_000,
  audioOffsetUs: 0, sensitivity: 1, pointerMode: "absolute",
  bindings: [["ShiftLeft"], ["KeyA"], ["KeyS"], ["KeyD"], ["KeyF"], ["Space"]],
};
export function rng(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x1_0000_0000;
  };
}
