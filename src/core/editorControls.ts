import { isSkyAreaNote, noteStartUs, type ControlEvent, type NoteV1 } from "./types";

export const PLAYBACK_RATE_MIN = 0.01;
export const PLAYBACK_RATE_MAX = 9.99;

/**
 * Parses an ordinary decimal using base-10 half-up rounding. Keeping the
 * input as text avoids binary floating-point surprises such as 9.995.
 */
export function parsePlaybackRateInput(input: string): number | undefined {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(input.trim());
  if (!match) return undefined;

  const integerDigits = match[1].replace(/^0+(?=\d)/, "");
  if (integerDigits.length > 1) return undefined;
  const integer = Number(integerDigits);
  const fraction = match[2] ?? "";
  const hundredthsDigits = fraction.padEnd(2, "0").slice(0, 2);
  let hundredths = integer * 100 + Number(hundredthsDigits);
  if (fraction.length > 2 && Number(fraction[2]) >= 5) hundredths += 1;
  if (hundredths < PLAYBACK_RATE_MIN * 100 || hundredths > PLAYBACK_RATE_MAX * 100) {
    return undefined;
  }
  return hundredths / 100;
}

/** Defensive normalization for non-text callers such as the store/audio layer. */
export function normalizePlaybackRate(value: number): number | undefined {
  if (!Number.isFinite(value) || value <= 0) return undefined;
  const rounded = Math.round((value + Number.EPSILON) * 100) / 100;
  return rounded >= PLAYBACK_RATE_MIN && rounded <= PLAYBACK_RATE_MAX
    ? rounded
    : undefined;
}

export function snapSubdivisionLabel(subdivision: number): string {
  const safeSubdivision = Math.max(1, Math.round(subdivision));
  return `${safeSubdivision * 4}分音`;
}

export type SelectionHorizontalMode = "ground" | "sky" | "none";

/**
 * Returns all chart object IDs whose authoring start time is inside the
 * inclusive range. This deliberately operates on the complete chart rather
 * than the currently visible Pixi viewport.
 */
export function objectIdsInTimeRange(
  notes: readonly NoteV1[],
  events: readonly ControlEvent[],
  startUs: number,
  endUs: number,
): string[] {
  if (!Number.isFinite(startUs) || !Number.isFinite(endUs)) return [];
  const lower = Math.min(startUs, endUs);
  const upper = Math.max(startUs, endUs);
  return [
    ...notes.filter((note) => {
      const timeUs = noteStartUs(note);
      return timeUs >= lower && timeUs <= upper;
    }).map((note) => note.id),
    ...events.filter((event) => event.timeUs >= lower && event.timeUs <= upper)
      .map((event) => event.id),
  ];
}

/**
 * Lane-visibility events share the integer ground-lane horizontal domain.
 * Tempo/scroll events and mixed ground/sky selections have no horizontal move.
 */
export function selectionHorizontalMode(
  notes: readonly NoteV1[],
  events: readonly ControlEvent[],
): SelectionHorizontalMode {
  if (events.some((event) => event.type !== "lane-visibility")) return "none";
  const groundNotes = notes.filter((note) => note.type === "tap" || note.type === "hold");
  const skyNotes = notes.filter((note) => note.type === "flick" || isSkyAreaNote(note));
  const hasGroundDomain = groundNotes.length > 0 || events.length > 0;
  const hasSkyDomain = skyNotes.length > 0;
  if (hasGroundDomain && !hasSkyDomain && groundNotes.length + skyNotes.length === notes.length) {
    return "ground";
  }
  if (hasSkyDomain && !hasGroundDomain && skyNotes.length === notes.length) return "sky";
  return "none";
}
