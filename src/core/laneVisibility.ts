import type { ControlEvent, LaneVisibilityEvent } from "./types";

export interface DisabledLaneInterval {
  lane: number;
  startUs: number;
  endUs: number;
}

interface IndexedLaneEvent {
  event: LaneVisibilityEvent;
  index: number;
}

function orderedLaneEvents(
  events: readonly ControlEvent[],
  lane: number,
): IndexedLaneEvent[] {
  return events
    .map((event, index) => ({ event, index }))
    .filter((item): item is IndexedLaneEvent => (
      item.event.type === "lane-visibility" && item.event.lane === lane
    ))
    .sort((left, right) => left.event.timeUs - right.event.timeUs || left.index - right.index);
}

/** Lanes are visible before their first editor-extension event. */
export function laneVisibleAt(
  events: readonly ControlEvent[],
  lane: number,
  timeUs: number,
): boolean {
  let visible = true;
  for (const { event } of orderedLaneEvents(events, lane)) {
    if (event.timeUs > timeUs) break;
    visible = event.enabled;
  }
  return visible;
}

/** Returns clipped OFF intervals for all six ground lanes. */
export function disabledLaneIntervals(
  events: readonly ControlEvent[],
  fromUs: number,
  toUs: number,
): DisabledLaneInterval[] {
  const startUs = Math.round(fromUs);
  const endUs = Math.round(toUs);
  if (endUs <= startUs) return [];
  const intervals: DisabledLaneInterval[] = [];

  for (let lane = 0; lane < 6; lane += 1) {
    const ordered = orderedLaneEvents(events, lane);
    let visible = true;
    let cursorUs = startUs;
    let index = 0;
    while (index < ordered.length && ordered[index].event.timeUs <= startUs) {
      visible = ordered[index].event.enabled;
      index += 1;
    }

    while (index < ordered.length && ordered[index].event.timeUs < endUs) {
      const eventTimeUs = ordered[index].event.timeUs;
      const previouslyVisible = visible;
      while (index < ordered.length && ordered[index].event.timeUs === eventTimeUs) {
        visible = ordered[index].event.enabled;
        index += 1;
      }
      if (visible !== previouslyVisible) {
        if (!previouslyVisible && eventTimeUs > cursorUs) {
          intervals.push({ lane, startUs: cursorUs, endUs: eventTimeUs });
        }
        cursorUs = Math.max(cursorUs, eventTimeUs);
      }
    }
    if (!visible && cursorUs < endUs) intervals.push({ lane, startUs: cursorUs, endUs });
  }
  return intervals;
}
