export type PatternSide = "left" | "right";

export interface FloorPatternMotif {
  readonly laneCoordinate: number;
  readonly depth: number;
  readonly halfWidth: number;
  readonly halfDepth: number;
  readonly shape: "triangle" | "diamond";
  readonly inverted: boolean;
  readonly alpha: number;
}

export interface AtmospherePatternTriangle {
  readonly side: PatternSide;
  readonly depth: number;
  readonly outset: number;
  readonly lift: number;
  readonly scale: number;
  readonly rotation: number;
  readonly alpha: number;
}

export interface AtmospherePatternBeam {
  readonly side: PatternSide;
  readonly nearDepth: number;
  readonly farDepth: number;
  readonly nearOutset: number;
  readonly farOutset: number;
  readonly alpha: number;
}

export interface SkyPatternDiamond {
  readonly ratio: number;
  readonly depth: number;
  readonly halfRatio: number;
  readonly halfDepth: number;
  readonly alpha: number;
}

export interface PerspectivePatternModel {
  readonly seed: number;
  readonly floorMotifs: readonly FloorPatternMotif[];
  readonly rulerDepths: readonly number[];
  readonly sideGrooveCoordinates: readonly number[];
  readonly sideBraceDepths: readonly number[];
  readonly atmosphereTriangles: readonly AtmospherePatternTriangle[];
  readonly atmosphereBeams: readonly AtmospherePatternBeam[];
  readonly skyDiamonds: readonly SkyPatternDiamond[];
}

const UINT32_RANGE = 0x1_0000_0000;
const DEFAULT_SEED = 0.417_239;

function normalizedSeed(seed: number): number {
  if (!Number.isFinite(seed)) return DEFAULT_SEED;
  return seed - Math.floor(seed);
}

function createGenerator(seed: number): () => number {
  let state = (
    Math.floor(normalizedSeed(seed) * (UINT32_RANGE - 1)) ^ 0xa511e9b3
  ) >>> 0;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / UINT32_RANGE;
  };
}

function frozenItems<T extends object>(items: T[]): readonly Readonly<T>[] {
  return Object.freeze(items.map((item) => Object.freeze(item)));
}

/**
 * Builds deterministic, original geometry used by both Canvas and WebGL paths.
 * The model intentionally contains no bitmap data or frame-time state.
 */
export function createPerspectivePatternModel(
  seed = DEFAULT_SEED,
): PerspectivePatternModel {
  const normalized = normalizedSeed(seed);
  const next = createGenerator(normalized);

  const floorMotifs: FloorPatternMotif[] = Array.from(
    { length: 13 },
    (_, index): FloorPatternMotif => {
      const lane = 1 + (index % 4);
      const row = Math.floor(index / 4);
      return {
        laneCoordinate: lane + 0.5 + (next() - 0.5) * 0.12,
        depth: 0.15 + row * 0.255 + (index % 4) * 0.027 + (next() - 0.5) * 0.025,
        halfWidth: 0.2 + next() * 0.09,
        halfDepth: 0.035 + next() * 0.022,
        shape: index % 3 === 1 ? "diamond" : "triangle",
        inverted: index % 2 === 1,
        alpha: 0.055 + next() * 0.035,
      };
    },
  ).filter((motif) => motif.depth + motif.halfDepth < 0.96);

  const rulerDepths = Array.from({ length: 34 }, (_, index) => (
    0.035 + index * (0.91 / 33)
  ));

  const sideGrooveCoordinates = Object.freeze([
    ...Array.from({ length: 13 }, (_, index) => 0.045 + index * 0.06),
    ...Array.from({ length: 13 }, (_, index) => 5.235 + index * 0.06),
  ]);

  const sideBraceDepths = Object.freeze([
    0.055, 0.105, 0.17, 0.255, 0.36, 0.49, 0.64, 0.79, 0.91,
  ]);

  const atmosphereTriangles: AtmospherePatternTriangle[] = Array.from(
    { length: 38 },
    (_, index): AtmospherePatternTriangle => ({
      side: index % 2 === 0 ? "left" : "right",
      depth: 0.035 + next() * 0.91,
      outset: 0.1 + next() * 0.78,
      lift: 0.005 + next() * 0.15,
      scale: 0.55 + next() * 0.9,
      rotation: (next() - 0.5) * Math.PI * 0.7,
      alpha: 0.075 + next() * 0.12,
    }),
  );

  const atmosphereBeams: AtmospherePatternBeam[] = Array.from(
    { length: 10 },
    (_, index): AtmospherePatternBeam => {
      const nearDepth = 0.06 + (index % 5) * 0.17 + next() * 0.035;
      return {
        side: index < 5 ? "left" : "right",
        nearDepth,
        farDepth: Math.min(0.98, nearDepth + 0.18 + next() * 0.2),
        nearOutset: 0.08 + next() * 0.38,
        farOutset: 0.42 + next() * 0.48,
        alpha: 0.055 + next() * 0.055,
      };
    },
  );

  const skyDiamonds: SkyPatternDiamond[] = Array.from(
    { length: 9 },
    (_, index): SkyPatternDiamond => ({
      ratio: 0.13 + (index % 3) * 0.37 + (next() - 0.5) * 0.04,
      depth: 0.16 + Math.floor(index / 3) * 0.3 + (next() - 0.5) * 0.035,
      halfRatio: 0.065 + next() * 0.025,
      halfDepth: 0.045 + next() * 0.02,
      alpha: 0.035 + next() * 0.025,
    }),
  );

  return Object.freeze({
    seed: normalized,
    floorMotifs: frozenItems(floorMotifs),
    rulerDepths: Object.freeze(rulerDepths),
    sideGrooveCoordinates,
    sideBraceDepths,
    atmosphereTriangles: frozenItems(atmosphereTriangles),
    atmosphereBeams: frozenItems(atmosphereBeams),
    skyDiamonds: frozenItems(skyDiamonds),
  });
}
