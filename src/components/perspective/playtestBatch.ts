import { GlProgram, Mesh, MeshGeometry, Shader, type Container, type Graphics } from "pixi.js";
import { PlayGeometry } from "./playtestGeometry";
import type { EditorLayers } from "./pixiScene";

const program = GlProgram.from({
  name: "playfield-colors",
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

/** One streaming mesh per draw order. Upload the used prefix of each
 * attribute and keep spare capacity when a chord leaves the screen. */
class PlayMesh extends PlayGeometry {
  private readonly geometry = new MeshGeometry({
    positions: this.positions, indices: this.indices, topology: "triangle-list", shrinkBuffersToFit: false,
  });
  private readonly shader = new Shader({ glProgram: program, resources: {} });
  private readonly mesh = new Mesh({ geometry: this.geometry, shader: this.shader });

  constructor(layer?: Container) {
    super();
    this.geometry.addAttribute("aTint", { buffer: this.colors, format: "float32x4" });
    this.mesh.eventMode = "none";
    layer?.addChild(this.mesh);
  }

  // The overlay borrows this mesh between the judgement lines and cursor.
  attach(layer: Container) { layer.addChild(this.mesh); }
  detach() { this.mesh.removeFromParent(); }

  upload() {
    this.mesh.visible = this.used > 0;
    if (!this.used) return;
    if (this.geometry.positions !== this.positions) {
      this.geometry.positions = this.positions;
      this.geometry.getBuffer("aTint").data = this.colors;
    }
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

export class PlaytestBatch {
  readonly heads: PlayMesh;
  readonly bodies: PlayMesh;
  readonly fields: PlayMesh;
  readonly flicks: PlayMesh;
  readonly feedback = new PlayMesh();
  private readonly meshes: PlayMesh[];

  constructor(layers: EditorLayers) {
    this.heads = new PlayMesh(layers.notes);
    this.bodies = new PlayMesh(layers.bodies);
    this.fields = new PlayMesh(layers.skyArea);
    this.flicks = new PlayMesh(layers.notes);
    this.meshes = [this.bodies, this.fields, this.heads, this.flicks, this.feedback];
  }

  get size() { return this.meshes.length; }
  begin() {
    this.feedback.detach();
    for (const mesh of this.meshes) mesh.reset();
  }
  upload() { for (const mesh of this.meshes) mesh.upload(); }
  dispose() { for (const mesh of this.meshes) mesh.dispose(); }
}

export type PaintTarget = Graphics | PlayGeometry;

export function fillShape(
  target: PaintTarget, xy: number[], color: number, alpha: number, anchor = 0,
) {
  if (target instanceof PlayGeometry) target.fan(xy, color, alpha, anchor);
  else target.poly(xy).fill({ color, alpha });
}

export function paintLine(target: PaintTarget, xy: number[], color: number, alpha: number, width: number) {
  if (target instanceof PlayGeometry) {
    target.stroke(xy, color, alpha, width);
    return;
  }
  target.moveTo(xy[0], xy[1]);
  for (let i = 2; i < xy.length; i += 2) target.lineTo(xy[i], xy[i + 1]);
  target.stroke({ color, alpha, width });
}
