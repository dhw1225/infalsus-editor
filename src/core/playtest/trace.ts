import { skyAreaBoundsAt, updateSkyAreaSafety } from "../skyArea";
import { FLICK_WINDOWS_US as F, SKY_WINDOWS_US } from "../sampling";
import { automatic, intersectsSweep, SKY_SCALE, type Judgement, type PlayInput, type SkySpan, type Target } from "./rules";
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
  return traceRange(session, target, start, end, evidenceUs, sky);
}

/** Read the very same Field track under a Flick. Keep the Field's own
 * seed, clipped lifetime and input order even for a 1 µs fragment or a
 * segment with no scoring points. Do not synthesize a Field judgement. */
export function fieldUnderFlick(session: PlaySession, target: Target, span: SkySpan, firstUs: number, lastUs: number) {
  if (target.family !== "flick" || automatic(session.chart.mode, "sky")) return [];
  const start = Math.max(firstUs, span.startUs);
  const end = Math.min(lastUs, span.endUs, session.chart.range.endUs - 1);
  // Size the grid to the whole Flick diagram. Keep at least eight slices
  // of each short curve, plus every real packet and transition below.
  const stepUs = Math.ceil(Math.min((lastUs - firstUs) / 200, (end - start) / 8));
  return end < start ? [] : traceRange(session, target, start, end, undefined, span, stepUs);
}

function traceRange(session: PlaySession, target: Target, start: number, end: number, evidenceUs?: number,
  sky?: SkySpan, stepUs = Math.ceil((end - start) / 200)) {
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
      points.push({ timeUs, x: x / SKY_SCALE, left, right, inside, linked, inputIndex,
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
  const step = Math.max(1, stepUs);
  // A history-based upgrade may have no physical sample at its exact time.
  // Include it on the inspection grid without inventing another swipe.
  const nextTime = (t: number) => Math.min(end, t + step, t < target.timeUs ? target.timeUs : Infinity,
    evidenceUs !== undefined && t < evidenceUs ? evidenceUs : Infinity);
  for (let t = start; ; t = nextTime(t)) {
    while (index < inputs.length && inputs[index].timeUs <= t) {
      const input = inputs[index++];
      if (input.kind !== "move" && input.kind !== "prime") continue;
      advance(input.timeUs);
      // The preceding endpoint at the same instant is already the origin
      // of this packet. Keep every distinct packet, skip only drawing copies.
      if (points.at(-1)?.timeUs !== input.timeUs) sample(input.timeUs);
      if (input.kind === "prime") track?.position(input.x);
      else track?.move(input.x, x);
      if (track && seed?.linkedBy === index - 1) track.state.linked = true;
      x = input.x;
      sample(input.timeUs, input.kind === "move" ? index - 1 : undefined);
    }
    advance(t);
    if (points.at(-1)?.timeUs !== t) sample(t);
    if (t === end) break;
  }
  return points;
}

/** Prefer the last position at a timestamp. Keyboard steps can inspect both sides of an instantaneous swipe. */
export function traceIndex(points: readonly TracePoint[], timeUs: number, inputIndex?: number) {
  let low = 0;
  let high = points.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (points[mid].timeUs <= timeUs) low = mid + 1;
    else high = mid;
  }
  if (inputIndex !== undefined) {
    for (let i = low - 1; i >= 0 && points[i].timeUs === timeUs; i--) {
      if (points[i].inputIndex === inputIndex) return i;
    }
  }
  return Math.max(0, low - 1);
}

export interface FieldOverlay { span: SkySpan; samples: TracePoint[] }

/** Only show an additional range when clipping actually changed the
 * effective piece of the swipe. Field tracking always sees the cursor. */
export function displacedSwipe(session: PlaySession, event: Judgement) {
  if (event.inputIndex === undefined || event.sweepEndX === undefined) return;
  const packet = session.inputs[event.inputIndex];
  if (packet?.kind !== "move") return;
  const raw = packet.rawX ?? packet.x;
  const from = event.sweepEndX - packet.dx;
  const visibleFrom = Math.max(0, Math.min(SKY_SCALE, raw - packet.dx));
  if (event.sweepEndX === packet.x && from === visibleFrom) return;
  return { from: from / SKY_SCALE, to: event.sweepEndX / SKY_SCALE, raw: raw / SKY_SCALE };
}

export function fieldReading({ span, samples }: FieldOverlay, point: TracePoint) {
  if (!samples.length || point.timeUs < samples[0].timeUs || point.timeUs > samples.at(-1)!.timeUs) return null;
  // The two graphs have different display grids. Every entry, departure,
  // lock and unlock is retained in the Field samples, so only the remainder
  // of the current interval needs to be evaluated at the inspection point.
  const q = samples[traceIndex(samples, point.timeUs, point.inputIndex)];
  if (q.safeUs === undefined || q.forcedUs === undefined) return null;
  const safe = updateSkyAreaSafety({
    remainingSafeUs: q.safeUs, remainingForcedMissUs: q.forcedUs, broken: !!q.forcedUs,
  }, point.timeUs - q.timeUs, q.inside);
  const { left, right } = skyAreaBoundsAt(span.segment, point.timeUs, true);
  const inside = point.x >= left - 1e-14 && point.x <= right + 1e-14;
  return { left, right, inside, safe };
}
