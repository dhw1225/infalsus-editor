export type PerspectiveRendererPreference = "webgl" | "canvas";

export interface PerspectiveVisualTestConfig {
  enabled: true;
  renderer?: PerspectiveRendererPreference;
  timeUs?: number;
  seed: number;
  resolution: number;
}

const DEFAULT_VISUAL_SEED = 0.417_239;

function finiteNumber(value: string | null): number | undefined {
  if (value === null || value.trim() === "") return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function parsePerspectiveVisualTestConfig(
  search: string,
): PerspectiveVisualTestConfig | undefined {
  const params = new URLSearchParams(search);
  if (params.get("visual-test") !== "1") return undefined;

  const rendererValue = params.get("renderer");
  const renderer = rendererValue === "webgl" || rendererValue === "canvas"
    ? rendererValue
    : undefined;
  const rawTimeUs = finiteNumber(params.get("visual-time-us"));
  const rawSeed = finiteNumber(params.get("visual-seed"));
  const rawResolution = finiteNumber(params.get("visual-resolution"));

  return {
    enabled: true,
    renderer,
    timeUs: rawTimeUs === undefined
      ? undefined
      : Math.max(0, Math.round(rawTimeUs)),
    seed: rawSeed === undefined ? DEFAULT_VISUAL_SEED : rawSeed,
    resolution: rawResolution === undefined
      ? 1
      : Math.min(2, Math.max(0.5, rawResolution)),
  };
}

export function currentPerspectiveVisualTestConfig(): PerspectiveVisualTestConfig | undefined {
  if (typeof window === "undefined") return undefined;
  return parsePerspectiveVisualTestConfig(window.location.search);
}
