import { groundLaneCoordinatePoint, skyAreaBoundsAt, skyPoint, type PerspectiveLayout } from "../../core";
import { SKY_SCALE, type Grade, type Judgement } from "../../core/playtest";
import type { PlayRunner } from "../../playtest/runner";

export const gradeNames: Record<Grade, string> = { exactPlus: "Shiny", exact: "Perfect", near: "NEAR", break: "BREAK" };
export const displayNames: Record<Grade, string> = { ...gradeNames, exactPlus: "EXACT", exact: "EXACT" };

export function timedHint(event: Judgement, includePerfect: boolean) {
  if (!event.errorUs || !(event.grade === "near" || (includePerfect && event.grade === "exact"))) return "";
  return event.errorUs < 0 ? "EARLY" : "LATE";
}

const priority = { exactPlus: 0, exact: 1, near: 2, break: 3 };

/** Both layers read along the same band just above the SKY judgement line.
 * Keep the originating lane's X, including the sloped side rails. */
export function contactPosition(layout: PerspectiveLayout, { target }: Judgement) {
  const y = skyPoint(layout, .5, 0).y;
  if (target.family !== "flick" && target.family !== "sky") {
    const { laneStart, laneSpan } = target.note;
    const p = groundLaneCoordinatePoint(layout, laneStart + laneSpan / 2, 0);
    return { x: p.x, y: y - layout.gameplayScale * (laneStart === 0 || laneStart === 5 ? 57 : 52) };
  }
  const { left, right } = target.family === "flick"
    ? { left: target.left / SKY_SCALE, right: target.right / SKY_SCALE }
    : skyAreaBoundsAt(target.span.segment, target.timeUs);
  const p = skyPoint(layout, (left + right) / 2, 0);
  return { x: p.x, y: y - layout.gameplayScale * 59 };
}

/** Leave the 52-unit prism and its outline readable under wide or central hits. */
export function labelHeight(layout: PerspectiveLayout, contact: { x: number; y: number }, cursorX: number) {
  const scale = layout.gameplayScale;
  const marker = skyPoint(layout, cursorX, 0);
  const distance = Math.abs(contact.x - marker.x) / scale;
  const adjust = Math.min(1, Math.max(0, (144 - distance) / 48));
  return contact.y - adjust * Math.max(0, contact.y - marker.y + 77 * scale);
}

export function createJudgementPainter(host: HTMLElement, layout: PerspectiveLayout) {
  const slots = Array.from(host.querySelectorAll<HTMLElement>(".pt-verdict"), (element) => ({
    element,
    text: element.querySelector("b")!,
    direction: element.querySelector("small")!,
    x: 0, y: 0, event: undefined as Judgement | undefined,
  }));
  const { viewport, gameplayScale: scale } = layout;
  const delta = host.querySelector<HTMLElement>(".pt-delta")!;
  const reduceSystem = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  return (run: PlayRunner) => {
    const { session, plan } = run;
    const { events } = session.state;
    const reduced = reduceSystem || plan.prefs.reducedMotion;
    const cursor = Number(run.controls.host.dataset.cursor ?? .5);
    let count = 0;
    let stacked = false;
    for (let i = events.length - 1; i >= Math.max(0, events.length - 48); i--) {
      const event = events[i];
      const elapsed = (run.feedbackUs - event.decidedUs) / plan.rate;
      if (elapsed >= 410_000) break;
      if (event.grade !== "break" && elapsed >= 310_000) continue;
      const position = contactPosition(layout, event);
      const { x } = position;
      const row = labelHeight(layout, position, cursor);
      let y = row;
      let index = 0;
      const sky = event.target.family === "sky" || event.target.family === "flick";
      while (index < count) {
        const slot = slots[index];
        if (Math.abs(slot.x - x) > 145 * scale || Math.abs(slot.y - y) > 59 * scale) { index++; continue; }
        const family = slot.event!.target.family;
        // Use a second row for the other layer when a chord shares its X with SKY.
        if (y === row && sky !== (family === "sky" || family === "flick")) {
          y -= 65 * scale;
          if (Math.abs(x - layout.width / 2) < 195 * scale) stacked = true;
          index = 0;
          continue;
        }
        break;
      }
      if (index === slots.length) continue;
      const slot = slots[index];
      if (index < count) {
        const later = slot.event!;
        if (later.decidedUs - event.decidedUs > 75_000 * plan.rate ||
          (priority[event.grade] <= priority[later.grade] &&
            !(event.errorUs !== undefined && later.errorUs === undefined && event.grade === later.grade))) continue;
      } else count++;
      slot.event = event;
      slot.x = x;
      slot.y = y;
    }
    if (delta.dataset.stacked !== String(stacked)) delta.dataset.stacked = String(stacked);
    for (let i = 0; i < slots.length; i++) {
      const { element, text, direction, event, x, y } = slots[i];
      if (i >= count || !event) {
        if (!element.hidden) element.hidden = true;
        continue;
      }
      const { grade } = event;
      const age = (run.feedbackUs - event.decidedUs) / (plan.rate * (grade === "break" ? 410_000 : 310_000));
      element.hidden = false;
      if (element.dataset.grade !== grade) {
        element.dataset.grade = grade;
        text.textContent = displayNames[grade];
        text.dataset.print = displayNames[grade];
      }
      const hint = plan.prefs.earlyLate && plan.prefs.earlyLatePosition === "default"
        ? timedHint(event, plan.prefs.exactEarlyLate) : "";
      if (direction.textContent !== hint) direction.textContent = hint;
      const lift = reduced ? 0 : (1 - (1 - age) ** 2) * scale * 12;
      const size = reduced ? 1 : 1 + Math.max(0, 0.13 - age * 0.72);
      if (!reduced) element.style.setProperty("--echo", String(Math.max(0, .53 - age * 1.09)));
      else element.style.setProperty("--echo", "0");
      element.style.transform = "translate3d(" + (x - viewport.x) + "px," + (y - viewport.y - lift) +
        "px,0) translate(-50%,-50%) scale(" + size + ")";
      element.style.opacity = String(Math.min(1, (1 - age) * 3.5));
    }
  };
}
