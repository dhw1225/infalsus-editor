import { SKY_AREA_SAFE_DURATION_US, skyAreaBoundsAt, updateSkyAreaSafety, type SkyAreaSegment } from "../../core";
import { intersectsSweep, SKY_SCALE, type Flick, type SkyStatus } from "../../core/playtest";
import { guideBand, SkyGuide } from "../../playtest/skyGuide";
import { GroundGuide } from "../../playtest/groundGuide";
import type { PlayRunner } from "../../playtest/runner";

export function areaDanger(status: SkyStatus): number {
  if (status.safety.broken || (!status.linked && !status.inside)) return 1;
  const debt = 1 - status.safety.remainingSafeUs / SKY_AREA_SAFE_DURATION_US;
  return debt <= 0.25 ? 0 : debt * debt;
}

/** Only active notes and visible, connected lockout spans are walked.
 * An upcoming locked span changes material, never the number of contacts. */
export class FeedbackState {
  private chart?: PlayRunner["chart"];
  private keys?: GroundGuide;
  private gestures?: SkyGuide;
  guideX?: number;
  keyMask = 0;
  wideLanes = 0;
  readonly areas = new Map<SkyAreaSegment, number>();
  readonly lockedUntil = new Map<SkyAreaSegment, number>();
  readonly holds = new Map<string, boolean>();
  readonly contacts = new Map<SkyAreaSegment, SkyStatus>();
  private readonly swipes: Flick[] = [];
  private readonly missedSwipes: Flick[] = [];

  /** Called newest first, on at most 40 recent events. Retry frames and
   * late batches can contain many superimposed flares. Preserve distinct
   * locations, directions and failures, without summing identical lights. */
  takeFlick(target: Flick, missed: boolean) {
    const list = missed ? this.missedSwipes : this.swipes;
    for (const drawn of list) {
      if (target.note.direction !== drawn.note.direction) continue;
      const shared = Math.min(target.right, drawn.right) - Math.max(target.left, drawn.left);
      const width = Math.max(target.right - target.left, drawn.right - drawn.left);
      if (shared >= .8 * width - 1e-8) return false;
    }
    list.push(target);
    return true;
  }

  sample(runner?: PlayRunner, next?: ReadonlyMap<SkyAreaSegment, SkyAreaSegment>, untilUs = Infinity) {
    this.areas.clear();
    this.lockedUntil.clear();
    this.holds.clear();
    this.contacts.clear();
    this.swipes.length = 0;
    this.missedSwipes.length = 0;
    if (this.chart !== runner?.chart) {
      this.chart = runner?.chart;
      this.keys = runner?.automaticGround ? new GroundGuide(runner.chart) : undefined;
      this.gestures = runner?.automaticSky ? new SkyGuide(runner.chart) : undefined;
    }
    this.keyMask = this.keys && runner ? this.keys.maskAt(runner.positionUs) : 0;
    this.guideX = undefined;
    this.wideLanes = 0;
    if (!runner) return;
    const { ground, sky, x, bridgedFields } = runner.session.state;
    const now = runner.automaticSky ? runner.positionUs : runner.session.timeUs;
    for (const note of ground.active) {
      this.holds.set(note.id, runner.automaticGround || ground.sustaining(note));
      if (note.laneSpan > 1) this.wideLanes |= ((1 << note.laneSpan) - 1) << note.laneStart;
    }
    for (const [span, area] of sky) {
      this.contacts.set(span.segment, area.at(now, x));
    }
    for (const [span, old] of bridgedFields) {
      // The visible path bridges up to 2 ms. The gap is inactive for
      // judgement and restores safety, even if the cursor is outside.
      const { left, right } = skyAreaBoundsAt(span.segment, span.endUs, true);
      const inside = intersectsSweep(left * SKY_SCALE, right * SKY_SCALE, x, x);
      this.contacts.set(span.segment, { timeUs: now, inside, linked: old.linked,
        safety: updateSkyAreaSafety(old.safety, now - span.endUs, false, false) });
    }
    for (const [segment, status] of this.contacts) {
      this.areas.set(segment, runner.automaticSky ? 0 : areaDanger(status));
      if (runner.automaticSky || !status.safety.broken) continue;
      const unlock = now + status.safety.remainingForcedMissUs;
      this.lockedUntil.set(segment, unlock);
      for (let s = next?.get(segment); s && s.startUs < Math.min(untilUs, unlock); s = next?.get(s)) {
        if (this.contacts.has(s) || this.lockedUntil.has(s)) break;
        this.lockedUntil.set(s, unlock);
      }
    }
    if (this.gestures) {
      const band = guideBand(this.contacts.keys(), runner.positionUs);
      this.guideX = this.gestures.at(runner.positionUs, band);
    }
  }
}
