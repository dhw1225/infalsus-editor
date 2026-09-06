import {
  GlProgram,
  Mesh,
  MeshGeometry,
  Shader,
  UniformGroup,
  type Container,
} from "pixi.js";
import type { PerspectivePoint, ProjectedVertex } from "../../core";
import type {
  CanvasPalette,
} from "./perspectiveTheme";
import { PERSPECTIVE_MATERIAL_CALIBRATION } from "./perspectiveTheme";
import type {
  EditorLayers,
  ManagedSurfaceMaterial,
} from "./pixiScene";

type MaterialPoint = PerspectivePoint & Partial<ProjectedVertex>;

export type PerspectiveSurfaceKind = "floor" | "left-side" | "right-side" | "sky";

const SURFACE_VERTEX = `
  in vec2 aPosition;
  in vec2 aUV;
  in float aInverseDepth;

  out vec2 vUV;
  out float vInverseDepth;
  out vec4 vColor;

  uniform mat3 uProjectionMatrix;
  uniform mat3 uWorldTransformMatrix;
  uniform mat3 uTransformMatrix;
  uniform vec4 uWorldColorAlpha;
  uniform vec4 uColor;

  void main(void) {
    vUV = aUV * aInverseDepth;
    vInverseDepth = aInverseDepth;
    vColor = uWorldColorAlpha * uColor;
    mat3 modelViewProjection = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
    gl_Position = vec4((modelViewProjection * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
  }
`;

const SURFACE_FRAGMENT = `
  precision highp float;

  in vec2 vUV;
  in float vInverseDepth;
  in vec4 vColor;
  out vec4 finalColor;

  uniform vec3 uNearColor;
  uniform vec3 uFarColor;
  uniform float uOpacity;
  uniform float uPatternOpacity;
  uniform float uSeed;
  uniform float uChartTime;

  float hash21(vec2 point) {
    point = fract(point * vec2(123.34, 456.21));
    point += dot(point, point + 45.32 + uSeed * 19.0);
    return fract(point.x * point.y);
  }

  void main(void) {
    vec2 uv = vUV / vInverseDepth;
    vec3 base = mix(uNearColor, uFarColor, smoothstep(0.0, 1.0, uv.y));
    vec2 cell = fract(uv * vec2(18.0, 42.0));
    float diagonal = 1.0 - smoothstep(0.010, 0.034, abs(cell.x - cell.y));
    float inverseDiagonal = 1.0 - smoothstep(0.010, 0.034, abs((1.0 - cell.x) - cell.y));
    float scanPhase = fract(uv.y * 96.0 - uChartTime * 0.12);
    float scan = 1.0 - smoothstep(0.0, 0.075, min(scanPhase, 1.0 - scanPhase));
    float grain = hash21(floor(uv * vec2(260.0, 420.0))) - 0.5;
    float pattern = max(diagonal, inverseDiagonal) * 0.55 + scan * 0.45;
    vec3 color = base + base * pattern * uPatternOpacity + grain * 0.018;
    float alpha = clamp(uOpacity, 0.0, 1.0);
    finalColor = vec4(color * alpha, alpha) * vColor;
  }
`;

const SURFACE_GL_PROGRAM = GlProgram.from({
  name: "perspective-surface",
  vertex: SURFACE_VERTEX,
  fragment: SURFACE_FRAGMENT,
});

function colorVector(color: number): Float32Array {
  return new Float32Array([
    ((color >> 16) & 0xff) / 255,
    ((color >> 8) & 0xff) / 255,
    (color & 0xff) / 255,
  ]);
}

export function surfaceMaterialColors(
  palette: CanvasPalette,
  kind: PerspectiveSurfaceKind,
): Readonly<{ near: number; far: number; opacity: number }> {
  if (kind === "left-side") {
    return Object.freeze({
      near: palette.leftSideNear,
      far: palette.leftSideFar,
      opacity: PERSPECTIVE_MATERIAL_CALIBRATION.sideOpacity,
    });
  }
  if (kind === "right-side") {
    return Object.freeze({
      near: palette.rightSideNear,
      far: palette.rightSideFar,
      opacity: PERSPECTIVE_MATERIAL_CALIBRATION.sideOpacity,
    });
  }
  if (kind === "sky") {
    return Object.freeze({
      near: palette.skyNear,
      far: palette.skyFar,
      opacity: PERSPECTIVE_MATERIAL_CALIBRATION.skyOpacity,
    });
  }
  return Object.freeze({
    near: palette.floorNear,
    far: palette.floorFar,
    opacity: PERSPECTIVE_MATERIAL_CALIBRATION.floorOpacity,
  });
}

export function chartTimeUniformSeconds(timeUs: number, reducedMotion: boolean): number {
  if (reducedMotion || !Number.isFinite(timeUs)) return 0;
  return Math.round(timeUs) / 1_000_000;
}

export function destroyPerspectiveSurfaceMaterials(layers: EditorLayers): void {
  layers.managedSurfaceMaterials.splice(0).forEach((material) => material.destroy());
}

export function addPerspectiveSurfaceMesh(
  layers: EditorLayers,
  layer: Container,
  points: readonly MaterialPoint[],
  kind: PerspectiveSurfaceKind,
): void {
  addPerspectiveSurfaceMeshes(layers, layer, [points], kind);
}

export function addPerspectiveSurfaceMeshes(
  layers: EditorLayers,
  layer: Container,
  polygons: ReadonlyArray<readonly MaterialPoint[]>,
  kind: PerspectiveSurfaceKind,
): void {
  if (!layers.capabilities.highQualityFilters || polygons.some((points) => points.length < 3)) return;
  const colors = surfaceMaterialColors(layers.palette, kind);
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const inverseDepths: number[] = [];
  polygons.forEach((points) => {
    const offset = positions.length / 2;
    points.forEach((point, index) => {
      positions.push(point.x, point.y);
      uvs.push(point.u ?? (index === 1 || index === 2 ? 1 : 0), point.v ?? (index >= 2 ? 1 : 0));
      inverseDepths.push(1 / (point.cameraDepth ?? 1));
    });
    for (let i = 1; i < points.length - 1; i += 1) indices.push(offset, offset + i, offset + i + 1);
  });
  const geometry = new MeshGeometry({
    positions: new Float32Array(positions),
    uvs: new Float32Array(uvs),
    indices: new Uint32Array(indices),
    topology: "triangle-list",
  });
  geometry.addAttribute("aInverseDepth", { buffer: new Float32Array(inverseDepths), format: "float32" });
  const surfaceUniforms = new UniformGroup({
    uNearColor: { value: colorVector(colors.near), type: "vec3<f32>" },
    uFarColor: { value: colorVector(colors.far), type: "vec3<f32>" },
    uOpacity: { value: colors.opacity, type: "f32" },
    uPatternOpacity: { value: PERSPECTIVE_MATERIAL_CALIBRATION.patternOpacity, type: "f32" },
    uSeed: { value: layers.capabilities.visualSeed, type: "f32" },
    uChartTime: { value: 0, type: "f32" },
  });
  const shader = new Shader({
    glProgram: SURFACE_GL_PROGRAM,
    resources: { surfaceUniforms },
  });
  const mesh = new Mesh({ geometry, shader });
  mesh.eventMode = "none";
  layer.addChild(mesh);
  let lastChartTime = Number.NaN;
  const managed: ManagedSurfaceMaterial = {
    meshCount: 1,
    setChartTime(timeUs) {
      const next = chartTimeUniformSeconds(timeUs, layers.capabilities.reducedMotion);
      if (next === lastChartTime) return;
      lastChartTime = next;
      surfaceUniforms.uniforms.uChartTime = next;
      surfaceUniforms.update();
    },
    destroy() {
      if (!mesh.destroyed) mesh.destroy();
      geometry.destroy();
      shader.destroy(false);
    },
  };
  layers.managedSurfaceMaterials.push(managed);
}

export function updatePerspectiveSurfaceTime(layers: EditorLayers, timeUs: number): void {
  layers.managedSurfaceMaterials.forEach((material) => material.setChartTime(timeUs));
}
