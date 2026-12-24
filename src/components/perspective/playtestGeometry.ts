import type { PerspectivePoint } from "../../core";

/** Reusable, premultiplied triangle data for the known playfield primitives.
 * General paths and editorial hit areas remain with Pixi Graphics. */
export class PlayGeometry {
  positions: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
  vertices = 0;
  used = 0;

  constructor(private capacity = 2048) {
    if (!Number.isSafeInteger(capacity) || capacity < 1) throw new RangeError("Invalid playfield vertex capacity");
    this.positions = new Float32Array(capacity * 2);
    this.colors = new Float32Array(capacity * 4);
    this.indices = new Uint32Array(capacity * 3);
  }

  reset() {
    this.vertices = this.used = 0;
  }

  private reserve(extra: number) {
    const required = this.vertices + extra;
    if (required <= this.capacity) return;
    while (required > this.capacity) this.capacity *= 2;
    const { positions, colors, indices } = this;
    this.positions = new Float32Array(this.capacity * 2);
    this.colors = new Float32Array(this.capacity * 4);
    this.indices = new Uint32Array(this.capacity * 3);
    this.positions.set(positions);
    this.colors.set(colors);
    this.indices.set(indices);
  }

  /** The two sampled Field edges share depth at every index. Triangulate
   * between matching rows, even when a bend makes the outline concave. */
  strip(a: PerspectivePoint[], b: PerspectivePoint[], color: number, alpha: number, fraction = 1) {
    this.reserve(a.length * 2);
    for (let i = 0; i < a.length; i++) {
      const v = this.vertices;
      this.vertex(a[i].x, a[i].y, color, alpha);
      this.vertex(a[i].x + (b[i].x - a[i].x) * fraction, a[i].y, color, alpha);
      if (i) {
        this.triangle(v - 2, v - 1, v);
        this.triangle(v, v - 1, v + 1);
      }
    }
  }

  dot(x: number, y: number, r: number, color: number, alpha: number) {
    const h = r * Math.SQRT1_2;
    this.fan([x, y - r, x + h, y - h, x + r, y, x + h, y + h,
      x, y + r, x - h, y + h, x - r, y, x - h, y - h], color, alpha);
  }

  private vertex(x: number, y: number, tint: number, alpha: number) {
    const i = this.vertices++;
    this.positions[2 * i] = x;
    this.positions[2 * i + 1] = y;
    this.colors[4 * i] = (tint >> 16) / 255 * alpha;
    this.colors[4 * i + 1] = ((tint >> 8) & 255) / 255 * alpha;
    this.colors[4 * i + 2] = (tint & 255) / 255 * alpha;
    this.colors[4 * i + 3] = alpha;
  }

  private triangle(a: number, b: number, c: number) {
    this.indices[this.used++] = a;
    this.indices[this.used++] = b;
    this.indices[this.used++] = c;
  }

  /** Lane bands use near L→R, far R→L. Each bevel shares the projected
   * endpoints of its neighbour, even along sloped sides. */
  append(points: PerspectivePoint[], color: number, alpha: number, farAlpha = alpha) {
    const n = points.length;
    if (n < 3) return;
    const offset = this.vertices;
    this.reserve(n);
    for (let i = 0; i < n; i++) {
      this.vertex(points[i].x, points[i].y, color, i * 2 < n ? alpha : farAlpha);
    }
    if (n === 3) this.triangle(offset, offset + 1, offset + 2);
    for (let i = 0; i + 1 < Math.floor(n / 2); i++) {
      const a = offset + i;
      const d = offset + n - i - 1;
      this.triangle(a, a + 1, d - 1);
      this.triangle(a, d - 1, d);
    }
  }

  /** Emit each particle directly, without allocating per-spark paths. */
  glint(x: number, y: number, w: number, h: number, inset: number, color: number, alpha: number) {
    const start = this.vertices;
    this.reserve(9);
    this.vertex(x, y, color, alpha);
    this.vertex(x, y - h, color, alpha);
    this.vertex(x + inset, y - inset, color, alpha);
    this.vertex(x + w, y, color, alpha);
    this.vertex(x + inset, y + inset, color, alpha);
    this.vertex(x, y + h, color, alpha);
    this.vertex(x - inset, y + inset, color, alpha);
    this.vertex(x - w, y, color, alpha);
    this.vertex(x - inset, y - inset, color, alpha);
    for (let i = 1; i <= 8; i++) this.triangle(start, start + i, start + i % 8 + 1);
  }

  /** Convex caps, or a fan around an explicitly chosen visible vertex. */
  fan(xy: readonly number[], color: number, alpha: number, anchor = 0) {
    const n = xy.length / 2;
    const offset = this.vertices;
    this.reserve(n);
    for (let i = 0; i < n; i++) this.vertex(xy[2 * i], xy[2 * i + 1], color, alpha);
    for (let i = 1; i + 1 < n; i++) {
      this.triangle(offset + anchor, offset + (anchor + i) % n, offset + (anchor + i + 1) % n);
    }
  }

  /** Butt caps and a shared miter at the gentle corners of an open stroke.
   * Skip coincident samples and bound the join for a near reversal. */
  stroke(xy: readonly number[], color: number, alpha: number, width: number) {
    this.reserve(xy.length);
    let nx = 0, ny = 0;
    let started = false;
    for (let i = 0; i < xy.length; i += 2) {
      const x = xy[i], y = xy[i + 1];
      let nextX = nx, nextY = ny;
      if (i + 2 < xy.length) {
        const dx = xy[i + 2] - x, dy = xy[i + 3] - y;
        const length = Math.hypot(dx, dy);
        if (!length) continue;
        nextX = -dy / length;
        nextY = dx / length;
      } else if (!started) return;
      const scale = width * .5 / Math.max(.25, 1 + nx * nextX + ny * nextY);
      const ox = (nx + nextX) * scale, oy = (ny + nextY) * scale;
      const v = this.vertices;
      this.vertex(x - ox, y - oy, color, alpha);
      this.vertex(x + ox, y + oy, color, alpha);
      if (started) {
        this.triangle(v - 2, v - 1, v);
        this.triangle(v, v - 1, v + 1);
      }
      nx = nextX;
      ny = nextY;
      started = true;
    }
  }
}
