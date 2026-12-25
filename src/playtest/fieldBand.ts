export type Band = { left: number; right: number };

/** Independently eased edges can cross. Preserve the centre line, never
 * turn the inverted gap into a filled target. Apply tolerance to the
 * original edges (never a collapsed display band) for contact or guidance. */
export function visibleBand(band: Band): Band {
  if (band.left <= band.right) return band;
  const center = (band.left + band.right) / 2;
  return { left: center, right: center };
}
