import { GlProgram, Mesh, MeshGeometry, Shader, type Container } from "pixi.js";
import type { PerspectivePoint } from "../../core";
import type { EditorLayers } from "./pixiScene";

const program = GlProgram.from({
  name: "ground-ribbons",
  vertex: `
    in vec2 aPosition;
    in vec4 aTint;
    out vec4 vColor;
    uniform mat3 uProjectionMatrix;
    uniform mat3 uWorldTransformMatrix;
    uniform mat3 uTransformMatrix;
    uniform vec4 uWorldColorAlpha;
    uniform vec4 uColor;
    void main() {
      vColor = aTint * uColor * uWorldColorAlpha;
      mat3 m = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
      gl_Position = vec4((m * vec3(aPosition, 1.)).xy, 0., 1.);
    }
  `,
  fragment: `
    in vec4 vColor;
    out vec4 finalColor;
    void main() { finalColor = vColor; }
  `,
});

/**
 * WebGL playtest only. Feed the same projected bands as Canvas to two
 * streaming meshes, instead of tessellating every bevel with Graphics.
 * Each band is near L→R followed by far R→L. The only other input is a
 * triangle for a diagonal facet. Sloped sides keep their own cross-sections.
 */
class BandMesh {
  private capacity = 2048;
  private xy = new Float32Array(this.capacity * 2);
  private rgba = new Float32Array(this.capacity * 4);
  private indices = new Uint32Array(this.capacity * 3);
  private vertices = 0;
  private used = 0;
  private readonly geometry = new MeshGeometry({
    positions: this.xy, indices: this.indices, topology: "triangle-list", shrinkBuffersToFit: false,
  });
  private readonly shader = new Shader({ glProgram: program, resources: {} });
  private readonly mesh = new Mesh({ geometry: this.geometry, shader: this.shader });

  constructor(layer: Container) {
    this.geometry.addAttribute("aTint", { buffer: this.rgba, format: "float32x4" });
    this.mesh.eventMode = "none";
    layer.addChild(this.mesh);
  }

  reset() {
    this.vertices = this.used = 0;
  }

  private grow(required: number) {
    while (this.capacity < required) this.capacity *= 2;
    const xy = new Float32Array(this.capacity * 2);
    const rgba = new Float32Array(this.capacity * 4);
    const indices = new Uint32Array(this.capacity * 3);
    xy.set(this.xy);
    rgba.set(this.rgba);
    indices.set(this.indices);
    this.geometry.positions = this.xy = xy;
    this.geometry.getBuffer("aTint").data = this.rgba = rgba;
    this.indices = indices;
  }

  append(points: PerspectivePoint[], color: number, alpha: number, farAlpha = alpha) {
    const n = points.length;
    if (n < 3) return;
    const offset = this.vertices;
    if (offset + n > this.capacity) this.grow(offset + n);
    const { xy, rgba, indices } = this;
    const red = (color >> 16) / 255;
    const green = ((color >> 8) & 255) / 255;
    const blue = (color & 255) / 255;
    for (let i = 0; i < n; i++) {
      const v = this.vertices++;
      xy[v * 2] = points[i].x;
      xy[v * 2 + 1] = points[i].y;
      // Continuous sheen follows each ribbon even across the side-lane seam.
      // Premultiply both ends before the GPU interpolates the vertex colours.
      const strength = i * 2 < n ? alpha : farAlpha;
      rgba[v * 4] = red * strength;
      rgba[v * 4 + 1] = green * strength;
      rgba[v * 4 + 2] = blue * strength;
      rgba[v * 4 + 3] = strength;
    }
    if (n === 3) {
      indices[this.used++] = offset;
      indices[this.used++] = offset + 1;
      indices[this.used++] = offset + 2;
      return;
    }
    for (let i = 0; i < n / 2 - 1; i++) {
      const a = offset + i;
      const d = offset + n - i - 1;
      indices[this.used++] = a;
      indices[this.used++] = a + 1;
      indices[this.used++] = d - 1;
      indices[this.used++] = a;
      indices[this.used++] = d - 1;
      indices[this.used++] = d;
    }
  }

  upload() {
    this.mesh.visible = this.used > 0;
    if (!this.used) return;
    this.geometry.getBuffer("aPosition").update(this.vertices * 8);
    this.geometry.getBuffer("aTint").update(this.vertices * 16);
    this.geometry.indices = this.indices.subarray(0, this.used);
  }

  dispose() {
    if (!this.mesh.destroyed) this.mesh.destroy();
    this.geometry.destroy();
    this.shader.destroy(false);
  }
}

export class GroundBatch {
  readonly heads: BandMesh;
  readonly bodies: BandMesh;

  constructor(layers: EditorLayers) {
    this.heads = new BandMesh(layers.notes);
    this.bodies = new BandMesh(layers.bodies);
  }
  begin() { this.heads.reset(); this.bodies.reset(); }
  upload() { this.heads.upload(); this.bodies.upload(); }
  dispose() { this.heads.dispose(); this.bodies.dispose(); }
}
