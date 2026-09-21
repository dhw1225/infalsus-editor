export interface CanvasPalette {
  readonly background: number;
  readonly floorNear: number;
  readonly floorFar: number;
  readonly floorInset: number;
  readonly lane: number;
  readonly laneDim: number;
  readonly leftSideNear: number;
  readonly leftSideFar: number;
  readonly leftEdge: number;
  readonly rightSideNear: number;
  readonly rightSideFar: number;
  readonly rightEdge: number;
  readonly skyNear: number;
  readonly skyFar: number;
  readonly skyEdge: number;
  readonly subdivision: number;
  readonly beat: number;
  readonly measure: number;
  readonly tapBody: number;
  readonly tapCore: number;
  readonly hold: number;
  readonly holdCore: number;
  readonly flickLeft: number;
  readonly flickRight: number;
  readonly skyArea: number;
  readonly skyAreaEdge: number;
  readonly skyAreaGlow: number;
  readonly tempo: number;
  readonly scroll: number;
  readonly laneEvent: number;
  readonly surfaceGround: number;
  readonly surfaceGroundEdge: number;
  readonly surfaceSky: number;
  readonly surfaceSkyEdge: number;
  readonly selected: number;
  readonly hovered: number;
}

const DEFAULT_CANVAS_PALETTE: CanvasPalette = {
  background: 0x0d0d10,
  floorNear: 0x263640,
  floorFar: 0x1c2b3b,
  floorInset: 0x35505d,
  lane: 0xc3fef9,
  laneDim: 0x5c93b8,
  leftSideNear: 0x262842,
  leftSideFar: 0x3f3e74,
  leftEdge: 0xc8b7f5,
  rightSideNear: 0x421a38,
  rightSideFar: 0x361332,
  rightEdge: 0xf4bac2,
  skyNear: 0x3d3f6e,
  skyFar: 0x242441,
  skyEdge: 0xa280f4,
  subdivision: 0x5c93b8,
  beat: 0x8ac4c4,
  measure: 0xc3fef9,
  tapBody: 0x87aea4,
  tapCore: 0xc3fef9,
  hold: 0x8ac4c4,
  holdCore: 0xc3fef9,
  flickLeft: 0xffd257,
  flickRight: 0x73efb4,
  skyArea: 0x7c6bc2,
  skyAreaEdge: 0xc8b7f5,
  skyAreaGlow: 0x6d5dba,
  tempo: 0xff668e,
  scroll: 0xffa55e,
  laneEvent: 0x8ac4c4,
  surfaceGround: 0x5c93b8,
  surfaceGroundEdge: 0xc3fef9,
  surfaceSky: 0x6d5dba,
  surfaceSkyEdge: 0xc8b7f5,
  selected: 0xffffff,
  hovered: 0xc3fef9,
};

/**
 * Surface opacity is inferred from the composited public JPEG: the source has
 * no material alpha channel. Region coordinates and source attribution live
 * in docs/research-mechanics.md and the repeatable measurement script.
 */
export const PERSPECTIVE_MATERIAL_CALIBRATION = Object.freeze({
  floorOpacity: 0.96,
  sideOpacity: 0.92,
  skyOpacity: 0.22,
  patternOpacity: 0.085,
  edgeCoreOpacity: 0.94,
  edgeGlowOpacity: 0.18,
  scanBandOpacity: 0.075,
});

/** Every renderer receives a frozen palette so scenes cannot leak theme mutations. */
export function createCanvasPalette(
  overrides: Partial<CanvasPalette> = {},
): CanvasPalette {
  return Object.freeze({ ...DEFAULT_CANVAS_PALETTE, ...overrides });
}

export const PERSPECTIVE_THEME = createCanvasPalette();

/** Deterministic note-material pulse sampled from chart time. */
export function materialPulseAt(currentTimeUs: number): number {
  if (!Number.isFinite(currentTimeUs)) return 0.9;
  return 0.9 + Math.sin(currentTimeUs / 140_000) * 0.1;
}

/** Deterministic judgement-line pulse sampled from chart time. */
export function judgementPulseAt(currentTimeUs: number): number {
  if (!Number.isFinite(currentTimeUs)) return 0.88;
  return 0.88 + Math.sin(currentTimeUs / 180_000) * 0.1;
}

export const CANVAS_PALETTE_TOKENS = {
  background: "--canvas-background",
  floorNear: "--canvas-floor-near",
  floorFar: "--canvas-floor-far",
  floorInset: "--canvas-floor-inset",
  lane: "--canvas-lane",
  laneDim: "--canvas-lane-dim",
  leftSideNear: "--canvas-left-side-near",
  leftSideFar: "--canvas-left-side-far",
  leftEdge: "--canvas-left-edge",
  rightSideNear: "--canvas-right-side-near",
  rightSideFar: "--canvas-right-side-far",
  rightEdge: "--canvas-right-edge",
  skyNear: "--canvas-sky-near",
  skyFar: "--canvas-sky-far",
  skyEdge: "--canvas-sky-edge",
  subdivision: "--canvas-subdivision",
  beat: "--canvas-beat",
  measure: "--canvas-measure",
  tapBody: "--canvas-tap-body",
  tapCore: "--canvas-tap-core",
  hold: "--canvas-hold",
  holdCore: "--canvas-hold-core",
  flickLeft: "--canvas-flick-left",
  flickRight: "--canvas-flick-right",
  skyArea: "--canvas-sky-area",
  skyAreaEdge: "--canvas-sky-area-edge",
  skyAreaGlow: "--canvas-sky-area-glow",
  tempo: "--canvas-tempo",
  scroll: "--canvas-scroll",
  laneEvent: "--canvas-lane-event",
  surfaceGround: "--canvas-surface-ground",
  surfaceGroundEdge: "--canvas-surface-ground-edge",
  surfaceSky: "--canvas-surface-sky",
  surfaceSkyEdge: "--canvas-surface-sky-edge",
  selected: "--canvas-selected",
  hovered: "--canvas-hovered",
} as const satisfies Record<keyof CanvasPalette, string>;

function rgbChannel(value: string): number | undefined {
  const trimmed = value.trim();
  const percentage = trimmed.endsWith("%");
  const numeric = Number.parseFloat(percentage ? trimmed.slice(0, -1) : trimmed);
  if (!Number.isFinite(numeric)) return undefined;
  const channel = percentage ? numeric * 2.55 : numeric;
  if (channel < 0 || channel > 255) return undefined;
  return Math.round(channel);
}

function parseCssColor(value: string): number | undefined {
  const trimmed = value.trim();
  const shortHex = /^#([0-9a-f]{3})$/i.exec(trimmed);
  if (shortHex) {
    return Number.parseInt(shortHex[1].split("").map((part) => part + part).join(""), 16);
  }
  const longHex = /^#([0-9a-f]{6})$/i.exec(trimmed);
  if (longHex) return Number.parseInt(longHex[1], 16);
  const rgb = /^rgb\(\s*([^,\s]+)[,\s]+([^,\s]+)[,\s]+([^,\s/)]+)\s*\)$/i.exec(trimmed);
  if (!rgb) return undefined;
  const channels = rgb.slice(1).map(rgbChannel);
  if (channels.some((channel) => channel === undefined)) return undefined;
  return (channels[0]! << 16) | (channels[1]! << 8) | channels[2]!;
}

/** Resolves browser theme tokens once at the Pixi boundary; core remains DOM-free. */
export function resolveCanvasPalette(element: Element): CanvasPalette {
  const styles = getComputedStyle(element);
  const resolved: { -readonly [Key in keyof CanvasPalette]?: number } = {};
  for (const key of Object.keys(CANVAS_PALETTE_TOKENS) as Array<keyof CanvasPalette>) {
    const value = parseCssColor(styles.getPropertyValue(CANVAS_PALETTE_TOKENS[key]));
    if (value !== undefined) resolved[key] = value;
  }
  return createCanvasPalette(resolved);
}
