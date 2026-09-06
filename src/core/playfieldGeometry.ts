/** Numeric reconstruction facts; see docs/playfield-geometry.md. No game asset data. */
export interface Vec3 { x: number; y: number; z: number }
export interface PlayfieldViewport { x: number; y: number; width: number; height: number }
export interface ProjectedVertex { x: number; y: number; cameraDepth: number; u: number; v: number }
export interface SurfaceVertex extends Vec3 { u: number; v: number }
export interface PlayfieldSurface {
  id: string;
  kind: "floor" | "left-side" | "right-side" | "wall-left" | "wall-right" | "frame" | "rail-left" | "rail-right";
  vertices: readonly SurfaceVertex[];
}

export const PLAYFIELD = {
  camera: {
    projection: "physical",
    gateFit: "horizontal",
    sensorWidthMm: 36,
    sensorHeightMm: 24,
    focalLengthMm: 20.784610748291016,
    /** Serialized sensor FOV, before fitting the resolution gate. */
    nominalVerticalFovDegrees: 60.000003814697266,
  },
  pitchDegrees: 24.329996111,
  cameraOffset: 2.979999542,
  near: 0.300000012,
  far: 1000,
  judgeZ: -1.499999046,
  judgeX: 0.002000305,
  noteHeight: 0.001100241,
  floorHeight: 0.0005,
  travelLength: 20.181811333,
  staticStartZ: -2.588187218,
  staticEndZ: 21.411810875,
  skyHeight: 0.469809979,
  skyLeft: -0.807999730,
  skyRight: 0.812000275,
  leftSide: { x: -0.976316750, y: 0.167085186 },
  rightSide: { x: 0.980642468, y: 0.167214423 },
  sideWidth: 0.45,
} as const;

const radians = Math.PI / 180;
export const CAMERA_COS = Math.cos(PLAYFIELD.pitchDegrees * radians);
export const CAMERA_SIN = Math.sin(PLAYFIELD.pitchDegrees * radians);
/** Unity physical Horizontal Gate Fit keeps the sensor's horizontal view. */
export function cameraFocalPixels(viewport: PlayfieldViewport): number {
  return viewport.width * PLAYFIELD.camera.focalLengthMm / PLAYFIELD.camera.sensorWidthMm;
}

export function effectiveVerticalFovDegrees(viewport: PlayfieldViewport): number {
  return 2 * Math.atan(viewport.height / (2 * cameraFocalPixels(viewport))) / radians;
}

export function fitPlayfieldViewport(width: number, height: number): PlayfieldViewport {
  const w = Math.max(1, Number.isFinite(width) ? width : 1);
  const h = Math.max(1, Number.isFinite(height) ? height : 1);
  const fittedWidth = Math.min(w, h * 16 / 9);
  const fittedHeight = fittedWidth * 9 / 16;
  return { x: (w - fittedWidth) / 2, y: (h - fittedHeight) / 2, width: fittedWidth, height: fittedHeight };
}

export function cameraDepth(point: Vec3): number {
  return PLAYFIELD.cameraOffset - CAMERA_SIN * point.y + CAMERA_COS * point.z;
}

/** Projection does not clamp world depth. Callers clip polygons before division. */
export function projectGamePoint(viewport: PlayfieldViewport, point: Vec3): ProjectedVertex {
  const d = cameraDepth(point);
  const focal = cameraFocalPixels(viewport);
  return {
    x: viewport.x + viewport.width / 2 + focal * point.x / d,
    y: viewport.y + viewport.height / 2 - focal * (CAMERA_COS * point.y + CAMERA_SIN * point.z) / d,
    cameraDepth: d, u: 0, v: 0,
  };
}

export function viewportContains(viewport: PlayfieldViewport, x: number, y: number): boolean {
  return x >= viewport.x && x <= viewport.x + viewport.width
    && y >= viewport.y && y <= viewport.y + viewport.height;
}

export function screenRay(viewport: PlayfieldViewport, x: number, y: number): { origin: Vec3; direction: Vec3 } {
  const focal = cameraFocalPixels(viewport);
  const cameraX = (x - viewport.x - viewport.width / 2) / focal;
  const cameraY = (viewport.y + viewport.height / 2 - y) / focal;
  return {
    origin: { x: 0, y: PLAYFIELD.cameraOffset * CAMERA_SIN, z: -PLAYFIELD.cameraOffset * CAMERA_COS },
    direction: { x: cameraX, y: CAMERA_COS * cameraY - CAMERA_SIN, z: CAMERA_SIN * cameraY + CAMERA_COS },
  };
}

/** Intersects the G-space plane y=slope*x+intercept; ray parameter is camera depth. */
export function intersectPlayfieldPlane(
  viewport: PlayfieldViewport, x: number, y: number, slope: number, intercept: number,
): Vec3 | undefined {
  const ray = screenRay(viewport, x, y);
  const denominator = ray.direction.y - slope * ray.direction.x;
  if (Math.abs(denominator) < 1e-12) return undefined;
  const d = (slope * ray.origin.x + intercept - ray.origin.y) / denominator;
  if (!Number.isFinite(d) || d < PLAYFIELD.near || d > PLAYFIELD.far) return undefined;
  return {
    x: ray.origin.x + d * ray.direction.x,
    y: ray.origin.y + d * ray.direction.y,
    z: ray.origin.z + d * ray.direction.z,
  };
}

export function depthToWorldZ(depth: number): number {
  return PLAYFIELD.judgeZ + depth * PLAYFIELD.travelLength;
}

export function worldZToDepth(z: number): number {
  return (z - PLAYFIELD.judgeZ) / PLAYFIELD.travelLength;
}

export function sideCrossSection(lane: 0 | 5, fraction: number, z: number): Vec3 {
  const center = lane === 0 ? PLAYFIELD.leftSide : PLAYFIELD.rightSide;
  const offset = (fraction - 0.5) * PLAYFIELD.sideWidth / Math.SQRT2;
  return { x: center.x + offset, y: center.y + (lane === 0 ? -offset : offset), z };
}

export function surfaceQuad(a: Vec3, b: Vec3, c: Vec3, d: Vec3): SurfaceVertex[] {
  return [{ ...a, u: 0, v: 0 }, { ...b, u: 1, v: 0 }, { ...c, u: 1, v: 1 }, { ...d, u: 0, v: 1 }];
}

export function horizontalQuad(left: number, right: number, y: number, startZ: number, endZ: number): SurfaceVertex[] {
  return surfaceQuad({ x: left, y, z: startZ }, { x: right, y, z: startZ }, { x: right, y, z: endZ }, { x: left, y, z: endZ });
}

export function sideQuad(lane: 0 | 5, startZ: number, endZ: number): SurfaceVertex[] {
  return surfaceQuad(sideCrossSection(lane, 0, startZ), sideCrossSection(lane, 1, startZ), sideCrossSection(lane, 1, endZ), sideCrossSection(lane, 0, endZ));
}

/** Camera-plane clipping preserves world UVs and accepts polygons of any size. */
export function projectSurface(viewport: PlayfieldViewport, vertices: readonly SurfaceVertex[]): ProjectedVertex[] {
  let polygon = [...vertices];
  for (const [limit, sign] of [[PLAYFIELD.near, 1], [PLAYFIELD.far, -1]] as const) {
    const result: SurfaceVertex[] = [];
    for (let i = 0; i < polygon.length; i += 1) {
      const a = polygon[i];
      const b = polygon[(i + 1) % polygon.length];
      const da = (cameraDepth(a) - limit) * sign;
      const db = (cameraDepth(b) - limit) * sign;
      if (da >= 0) result.push(a);
      if ((da >= 0) !== (db >= 0)) {
        const t = da / (da - db);
        result.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t, u: a.u + (b.u - a.u) * t, v: a.v + (b.v - a.v) * t });
      }
    }
    polygon = result;
  }
  return polygon.map((point) => ({ ...projectGamePoint(viewport, point), u: point.u, v: point.v }));
}

function wall(center: Vec3, dx: Vec3, dy: Vec3): SurfaceVertex[] {
  const point = (u: number, v: number) => ({ x: center.x + u * dx.x + v * dy.x, y: center.y + u * dx.y + v * dy.y, z: center.z + u * dx.z + v * dy.z });
  return surfaceQuad(point(0.5, -0.5), point(0.5, 0.5), point(-0.5, 0.5), point(-0.5, -0.5));
}

export function staticPlayfieldSurfaces(): PlayfieldSurface[] {
  const { staticStartZ: start, staticEndZ: end } = PLAYFIELD;
  const surfaces: PlayfieldSurface[] = Array.from({ length: 4 }, (_, i) => ({
    id: `lane-${i + 1}`, kind: "floor", vertices: horizontalQuad(-0.8 + i * 0.4, -0.4 + i * 0.4, PLAYFIELD.floorHeight, start, end),
  }));
  surfaces.push(
    { id: "shift", kind: "left-side", vertices: sideQuad(0, start, end) },
    { id: "space", kind: "right-side", vertices: sideQuad(5, start, end) },
    { id: "left-wall", kind: "wall-left", vertices: wall({ x: -1.208006054, y: 0.489883244, z: 9.821812630 }, { x: 0.042074815, y: -0.050140355, z: -24.999916533 }, { x: -0.241044477, y: 0.287265729, z: -0.000981824 }) },
    { id: "right-wall", kind: "wall-right", vertices: wall({ x: 1.212253302, y: 0.490091324, z: 9.821812630 }, { x: -0.042069413, y: -0.050137836, z: -24.999916540 }, { x: -0.241044496, y: -0.287265751, z: 0.000981743 }) },
  );
  [-0.807999697, -0.397999671, 0.002000305, 0.402000281, 0.812000307].forEach((x, i) => {
    const outer = i === 0 || i === 4;
    const halfWidth = outer ? 0.02 : 0.01;
    surfaces.push({ id: `frame-${i}`, kind: "frame", vertices: horizontalQuad(x - halfWidth, x + halfWidth, outer ? 0.02 : 0.0006, start + (outer ? 0 : 0.005), end - (outer ? 0 : 0.005)) });
  });
  for (const [x, y, halfX, halfY, kind] of [
    [-1.262864321, 0.455047071, 0.256311357 / 2, -0.256311446 / 2, "rail-left"],
    [1.266864538, 0.455046356, 0.256310701 / 2, 0.256309986 / 2, "rail-right"],
  ] as const) {
    surfaces.push({ id: kind, kind, vertices: surfaceQuad({ x: x - halfX, y: y - halfY, z: start }, { x: x + halfX, y: y + halfY, z: start }, { x: x + halfX, y: y + halfY, z: end }, { x: x - halfX, y: y - halfY, z: end }) });
  }
  return surfaces;
}
