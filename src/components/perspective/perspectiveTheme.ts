export interface CanvasPalette {
  background: number;
  floorNear: number;
  floorFar: number;
  floorInset: number;
  lane: number;
  laneDim: number;
  leftSideNear: number;
  leftSideFar: number;
  leftEdge: number;
  rightSideNear: number;
  rightSideFar: number;
  rightEdge: number;
  skyNear: number;
  skyFar: number;
  skyEdge: number;
  subdivision: number;
  beat: number;
  measure: number;
  tapBody: number;
  tapCore: number;
  hold: number;
  holdCore: number;
  flickLeft: number;
  flickRight: number;
  skyArea: number;
  skyAreaEdge: number;
  skyAreaGlow: number;
  tempo: number;
  scroll: number;
  laneEvent: number;
  surfaceGround: number;
  surfaceGroundEdge: number;
  surfaceSky: number;
  surfaceSkyEdge: number;
  selected: number;
  hovered: number;
}

export const PERSPECTIVE_THEME: CanvasPalette = {
  background: 0x050912,
  floorNear: 0x0b2536,
  floorFar: 0x07111e,
  floorInset: 0x102f42,
  lane: 0x56c7ee,
  laneDim: 0x28627d,
  leftSideNear: 0x3c326d,
  leftSideFar: 0x17152e,
  leftEdge: 0xc4a5ff,
  rightSideNear: 0x5a1f38,
  rightSideFar: 0x21101e,
  rightEdge: 0xff7f9d,
  skyNear: 0x3f4d99,
  skyFar: 0x17152e,
  skyEdge: 0xb58aff,
  subdivision: 0x376079,
  beat: 0x6da3b9,
  measure: 0xc4eaff,
  tapBody: 0x76cfe9,
  tapCore: 0xdaf8ff,
  hold: 0x45c9f1,
  holdCore: 0xf4ffff,
  flickLeft: 0xb884ff,
  flickRight: 0x73efb4,
  skyArea: 0xc3acff,
  skyAreaEdge: 0xf8efff,
  skyAreaGlow: 0x7247e1,
  tempo: 0xff668e,
  scroll: 0xffa55e,
  laneEvent: 0x84e0ff,
  surfaceGround: 0x2b9dcc,
  surfaceGroundEdge: 0x73dfff,
  surfaceSky: 0x8874df,
  surfaceSkyEdge: 0xd1c4ff,
  selected: 0xffffff,
  hovered: 0x91efff,
};

function cssColor(styles: CSSStyleDeclaration, token: string, fallback: number): number {
  const value = styles.getPropertyValue(token).trim();
  const match = /^#([0-9a-f]{6})$/i.exec(value);
  return match ? Number.parseInt(match[1], 16) : fallback;
}

/** Resolves browser theme tokens once at the Pixi boundary; core remains DOM-free. */
export function resolveCanvasPalette(element: Element): CanvasPalette {
  const styles = getComputedStyle(element);
  return {
    ...PERSPECTIVE_THEME,
    background: cssColor(styles, "--canvas-background", PERSPECTIVE_THEME.background),
    floorNear: cssColor(styles, "--canvas-floor-near", PERSPECTIVE_THEME.floorNear),
    floorFar: cssColor(styles, "--canvas-floor-far", PERSPECTIVE_THEME.floorFar),
    lane: cssColor(styles, "--canvas-lane", PERSPECTIVE_THEME.lane),
    laneDim: cssColor(styles, "--canvas-lane-dim", PERSPECTIVE_THEME.laneDim),
    selected: cssColor(styles, "--canvas-selected", PERSPECTIVE_THEME.selected),
    hovered: cssColor(styles, "--canvas-hovered", PERSPECTIVE_THEME.hovered),
  };
}
