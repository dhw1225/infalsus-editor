import { SKY_AREA_SAFE_DURATION_US, type SkyAreaSegment } from "../../core";
import { type SkyStatus } from "../../core/playtest";
import { guideBand, SkyGuide } from "../../playtest/skyGuide";
import { GroundGuide } from "../../playtest/groundGuide";
import type { PlayRunner } from "../../playtest/runner";

export function areaDanger(status: SkyStatus): number {
  if (status.safety.broken || (!status.linked && !status.inside)) return 1;
  const debt = 1 - status.safety.remainingSafeUs / SKY_AREA_SAFE_DURATION_US;
  return debt <= 0.25 ? 0 : debt * debt;
}

/** Only the current active sets are walked. The body and contact pass observe the same instant. */
export class FeedbackState {
  private chart?: PlayRunner["chart"];
  private keys?: GroundGuide;
  private gestures?: SkyGuide;
  guideX?: number;
  keyMask = 0;
  readonly areas = new Map<SkyAreaSegment, number>();
  readonly holds = new Map<string, boolean>();
  readonly contacts = new Map<SkyAreaSegment, SkyStatus>();

  sample(runner?: PlayRunner) {
    this.areas.clear();
    this.holds.clear();
    this.contacts.clear();
    if (this.chart !== runner?.chart) {
      this.chart = runner?.chart;
      this.keys = runner?.automaticGround ? new GroundGuide(runner.chart) : undefined;
      this.gestures = runner?.automaticSky ? new SkyGuide(runner.chart) : undefined;
    }
    this.keyMask = this.keys && runner ? this.keys.maskAt(runner.positionUs) : 0;
    this.guideX = undefined;
    if (!runner) return;
    const { ground, sky, x } = runner.session.state;
    for (const note of ground.active) {
      this.holds.set(note.id, runner.automaticGround || ground.sustaining(note));
    }
    for (const [span, area] of sky) {
      const status = area.at(runner.automaticSky ? runner.positionUs : runner.session.timeUs, x);
      this.contacts.set(span.segment, status);
      this.areas.set(span.segment, runner.automaticSky ? 0 : areaDanger(status));
    }
    if (this.gestures) {
      const band = guideBand(this.contacts.keys(), runner.positionUs);
      this.guideX = this.gestures.at(runner.positionUs, band);
    }
  }
}
