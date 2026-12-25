import { skyAreaBoundsAt } from "../skyArea";
import { FLICK_WINDOWS_US as F, SKY_WINDOWS_US } from "../sampling";
import { automatic, intersectsSweep, SKY_SCALE, type PlayInput, type Target } from "./rules";
import type { PlaySession } from "./simulation";
import { SkyTrack } from "./sky";

export interface TracePoint {
  timeUs: number;
  x: number;
  left: number;
  right: number;
  inside: boolean;
  /** Present on the endpoint of an actual movement, never a drawing sample. */
  inputIndex?: number;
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
export function traceFor(session: PlaySession, target: Target, evidenceUs?: number, contactIndex?: number): TracePoint[] {
  if ((target.family !== "sky" && target.family !== "flick") || automatic(session.chart.mode, target.family)) return [];
  const sky = target.family === "sky" ? target.span : undefined;
  const leadUs = F.near + Math.round(F.movementHistory * Math.max(1, session.chart.rate)) + 10_000;
  // A device-time-valid stroke may precede the nominal chart-time lookback
  // when the audio output clock has corrected between two input batches.
  const contact = contactIndex === undefined ? undefined : session.inputs[contactIndex];
  const start = sky ? Math.max(sky.startUs, target.timeUs - 1_000_000) :
    Math.min(target.timeUs - leadUs, contact?.kind === "move" ? contact.timeUs - 10_000 : Infinity);
  const end = sky
    ? Math.min(sky.endUs, session.chart.range.endUs - 1, target.timeUs + SKY_WINDOWS_US.near + 1)
    : target.timeUs + F.near + 10_000;
  const inputs = session.inputs;
  let index = inputIndex(inputs, sky?.startUs ?? start);
  const seed = sky && session.state.skySeeds.get(sky);
  let x = seed?.x ?? SKY_SCALE / 2;
  if (!seed) {
    for (let i = index - 1; i >= 0; i--) {
      const prev = inputs[i];
      if (prev.kind === "move" || prev.kind === "prime") { x = prev.x; break; }
    }
  }
  const track = sky && new SkyTrack(sky, x);
  if (track && seed) Object.assign(track.state, seed.status);
  const points: TracePoint[] = [];
  const sample = (timeUs: number, inputIndex?: number) => {
    if (timeUs < start) return;
    if (track && sky) {
      const { inside, safety, linked } = track.state;
      const { left, right } = skyAreaBoundsAt(sky.segment, timeUs, true);
      points.push({ timeUs, x: x / SKY_SCALE, left, right, inside, linked,
        safeUs: safety.remainingSafeUs, forcedUs: safety.remainingForcedMissUs });
    } else if (target.family === "flick") {
      points.push({ timeUs, x: x / SKY_SCALE, left: target.left / SKY_SCALE, right: target.right / SKY_SCALE,
        inputIndex, inside: intersectsSweep(target.left, target.right, x, x) });
    }
  };
  const advance = (timeUs: number) => {
    if (!track) return;
    if (track.state.timeUs < start) track.advance(Math.min(timeUs, start), x);
    if (timeUs > start) track.traceUntil(timeUs, x, sample);
  };
  const step = Math.max(1, Math.ceil((end - start) / 200));
  // A history-based upgrade may have no physical sample at its exact time.
  // Include it on the inspection grid without inventing another swipe.
  const nextTime = (t: number) => Math.min(end, t + step, t < target.timeUs ? target.timeUs : Infinity,
    evidenceUs !== undefined && t < evidenceUs ? evidenceUs : Infinity);
  for (let t = start; ; t = nextTime(t)) {
    while (index < inputs.length && inputs[index].timeUs <= t) {
      const input = inputs[index++];
      if (input.kind !== "move" && input.kind !== "prime") continue;
      advance(input.timeUs);
      sample(input.timeUs);
      if (input.kind === "prime") track?.position(input.x);
      else track?.move(input.x, x);
      if (track && seed?.linkedBy === index - 1) track.state.linked = true;
      x = input.x;
      sample(input.timeUs, input.kind === "move" ? index - 1 : undefined);
    }
    advance(t);
    sample(t);
    if (t === end) break;
  }
  return points;
}
