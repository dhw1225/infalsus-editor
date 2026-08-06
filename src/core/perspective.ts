export type PerspectiveLayer = "ground" | "sky";

export interface PerspectiveLayout {
  width: number;
  height: number;
  horizonY: number;
  groundJudgeY: number;
  skyJudgeY: number;
  leftTop: number;
  rightTop: number;
  leftBottom: number;
  rightBottom: number;
  skyLineLeft: number;
  skyLineRight: number;
}

const PERSPECTIVE_POWER = 1.7;

/**
 * Ratios measured from the game's gameplay scene and cross-checked against the
 * public gameplay reel. They describe screen-space composition, not copied
 * assets: the central ground and sky judgement spans are effectively equal,
 * while the decorative sky judgement line also covers the two side inputs.
 */
export const GAMEPLAY_LAYOUT_RATIOS = {
  horizonY: 0.075,
  groundJudgeY: 0.88,
  skyJudgeY: 0.63,
  trackLeft: 0.135,
  trackRight: 0.865,
  trackTopLeft: 0.43,
  trackTopRight: 0.57,
  skyLineLeft: 0.015,
  skyLineRight: 0.985,
} as const;

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

function screenProgress(progress: number): number {
  return clamp(progress, 0, 1) ** PERSPECTIVE_POWER;
}

export function createPerspectiveLayout(width: number, height: number): PerspectiveLayout {
  const horizonY = clamp(height * GAMEPLAY_LAYOUT_RATIOS.horizonY, 24, height * 0.2);
  const groundJudgeY = clamp(
    height * GAMEPLAY_LAYOUT_RATIOS.groundJudgeY,
    horizonY + 80,
    height - 24,
  );
  const skyJudgeY = clamp(
    height * GAMEPLAY_LAYOUT_RATIOS.skyJudgeY,
    horizonY + 48,
    groundJudgeY - 64,
  );
  return {
    width,
    height,
    horizonY,
    groundJudgeY,
    skyJudgeY,
    leftTop: width * GAMEPLAY_LAYOUT_RATIOS.trackTopLeft,
    rightTop: width * GAMEPLAY_LAYOUT_RATIOS.trackTopRight,
    leftBottom: width * GAMEPLAY_LAYOUT_RATIOS.trackLeft,
    rightBottom: width * GAMEPLAY_LAYOUT_RATIOS.trackRight,
    skyLineLeft: width * GAMEPLAY_LAYOUT_RATIOS.skyLineLeft,
    skyLineRight: width * GAMEPLAY_LAYOUT_RATIOS.skyLineRight,
  };
}

export function progressAtDepth(depth: number): number {
  return 1 - Math.min(1, Math.max(0, depth));
}

export function leftAt(layout: PerspectiveLayout, progress: number): number {
  return layout.leftTop + (layout.leftBottom - layout.leftTop) * screenProgress(progress);
}

export function rightAt(layout: PerspectiveLayout, progress: number): number {
  return layout.rightTop + (layout.rightBottom - layout.rightTop) * screenProgress(progress);
}

export function xAt(layout: PerspectiveLayout, ratio: number, progress: number): number {
  return leftAt(layout, progress) + ratio * (rightAt(layout, progress) - leftAt(layout, progress));
}

export function yAt(
  layout: PerspectiveLayout,
  layer: PerspectiveLayer,
  progress: number,
): number {
  const judgeY = layer === "ground" ? layout.groundJudgeY : layout.skyJudgeY;
  return layout.horizonY + screenProgress(progress)
    * (judgeY - layout.horizonY);
}

export function depthAtY(
  layout: PerspectiveLayout,
  layer: PerspectiveLayer,
  y: number,
): number | undefined {
  const judgeY = layer === "ground" ? layout.groundJudgeY : layout.skyJudgeY;
  if (y < layout.horizonY || y > judgeY) return undefined;
  const progress = ((y - layout.horizonY) / (judgeY - layout.horizonY)) ** (1 / PERSPECTIVE_POWER);
  return 1 - progress;
}

export function ratioAtX(
  layout: PerspectiveLayout,
  x: number,
  depth: number,
): number | undefined {
  const progress = progressAtDepth(depth);
  const left = leftAt(layout, progress);
  const right = rightAt(layout, progress);
  if (x < left || x > right) return undefined;
  return (x - left) / (right - left);
}

export function laneAtX(
  layout: PerspectiveLayout,
  x: number,
  depth: number,
): number | undefined {
  const ratio = ratioAtX(layout, x, depth);
  return ratio === undefined ? undefined : Math.min(5, Math.floor(ratio * 6));
}
