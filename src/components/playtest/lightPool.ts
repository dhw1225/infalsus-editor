import { Sprite, Texture, type Container } from "pixi.js";

/** One soft white envelope for every flare, stretched and tinted at draw time. */
function createLight() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext("2d")!;
  const light = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  light.addColorStop(0, "#fff");
  light.addColorStop(0.13, "#ffffffca");
  light.addColorStop(0.32, "#ffffff74");
  light.addColorStop(0.65, "#ffffff1f");
  light.addColorStop(1, "#ffffff00");
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, 128, 128);
  return Texture.from(canvas, true);
}

export class LightPool {
  private readonly texture = createLight();
  private readonly sprites: Sprite[] = [];
  private used = 0;
  private limit = 72;

  constructor(private readonly layer: Container, private readonly additive: boolean) {}

  /** Static lights belong to the track layer and are discarded on a resize. */
  haze(layer: Container, x: number, y: number, width: number, height: number, tint: number, strength: number) {
    const sprite = new Sprite(this.texture);
    sprite.anchor.set(0.5);
    sprite.position.set(x, y);
    sprite.scale.set(width / 128, height / 128);
    sprite.tint = tint;
    sprite.alpha = strength;
    sprite.eventMode = "none";
    layer.addChild(sprite);
  }

  begin() {
    while (this.used) this.sprites[--this.used].visible = false;
    this.limit = 72;
  }

  /** Dense chords cannot starve the active Field or the cursor of light. */
  sky() { this.limit = 92; }
  pointer() { this.limit = 96; }

  light(x: number, y: number, width: number, height: number, tint: number, strength: number, angle = 0) {
    if (this.used >= this.limit || strength < 0.015) return;
    if (this.used === this.sprites.length) {
      const sprite = new Sprite(this.texture);
      sprite.anchor.set(0.5);
      sprite.eventMode = "none";
      // Pixi's Canvas batching can retain additive composition on subsequent
      // Graphics. Keep source-over on that backend, including between frames.
      if (this.additive) sprite.blendMode = "add";
      this.layer.addChild(sprite);
      this.sprites.push(sprite);
    }
    const sprite = this.sprites[this.used++];
    sprite.visible = true;
    sprite.alpha = strength;
    sprite.position.set(x, y);
    sprite.scale.set(width / 128, height / 128);
    sprite.rotation = angle;
    sprite.tint = tint;
  }

  dispose() {
    this.sprites.forEach((s) => { if (!s.destroyed) s.destroy(); });
    this.texture.destroy(true);
  }
}
