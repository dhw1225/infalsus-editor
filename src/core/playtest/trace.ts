import { skyAreaBoundsAt } from "../skyArea";
import { SKY_SCALE, type PlayInput, type Target } from "./rules";
import type { PlaySession } from "./simulation";
import { SkyTrack } from "./sky";

export interface TracePoint {
  timeUs: number;
  x: number;
  left: number;
  right: number;
  inside: boolean;
  safeUs?: number;
  forcedUs?: number;
  linked?: boolean;
}

function inputIndex(inputs: readonly PlayInput[], timeUs: number): number {
  let lo = 0;
  let hi = inputs.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (inputs[mid].timeUs < timeUs) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Reconstruct a local trace from captured samples, keeping the safety inherited at the join. */
export function traceFor(session: PlaySession, target: Target): TracePoint[] {
  if (target.family !== "sky" && target.family !== "flick") return [];
  const sky = target.family === "sky" ? target.span : undefined;
  const start = Math.max(sky?.startUs ?? -Infinity, target.timeUs - (sky ? 1_000_000 : 260_000));
  const end = Math.min(sky?.endUs ?? Infinity, target.timeUs + (sky ? 150_000 : 210_000));
  const inputs = session.inputs;
  let index = inputIndex(inputs, sky?.startUs ?? start);
  const seed = sky && session.state.skySeeds.get(sky);
  let x = seed?.x ?? SKY_SCALE / 2;
  if (!seed) {
    for (let i = index - 1; i >= 0; i--) {
      const prev = inputs[i];
      if (prev.kind === "move") { x = prev.x; break; }
    }
  }
  const track = sky && new SkyTrack(sky, x);
  if (track && seed) Object.assign(track.state, seed.status);
  const points: TracePoint[] = [];
  const sample = (timeUs: number) => {
    if (timeUs < start) return;
    if (track && sky) {
      const { inside, safety, linked } = track.state;
      const { left, right } = skyAreaBoundsAt(sky.segment, timeUs, true);
      points.push({ timeUs, x: x / SKY_SCALE, left, right, inside, linked,
        safeUs: safety.remainingSafeUs, forcedUs: safety.remainingForcedMissUs });
    } else if (target.family === "flick") {
      points.push({ timeUs, x: x / SKY_SCALE, left: target.left / SKY_SCALE, right: target.right / SKY_SCALE,
        inside: x >= target.left && x <= target.right });
    }
  };
  const step = Math.max(1, Math.ceil((end - start) / 200));
  // Include every captured horizontal change and the exact tick itself, even
  // when it lies off the drawing grid. Never assign a new time to a gesture.
  for (let t = start; ; t = Math.min(end, t + step, t < target.timeUs ? target.timeUs : Infinity)) {
    while (index < inputs.length && inputs[index].timeUs <= t) {
      const input = inputs[index++];
      if (input.kind !== "move") continue;
      track?.advance(input.timeUs, x);
      sample(input.timeUs);
      track?.move(input.x, x);
      x = input.x;
      sample(input.timeUs);
    }
    track?.advance(t, x);
    sample(t);
    if (t === end) break;
  }
  return points;
}
