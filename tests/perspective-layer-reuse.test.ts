import { Container, Graphics, Rectangle } from "pixi.js";
import { describe, expect, it, vi } from "vitest";
import {
  acquireGraphics,
  acquireText,
  beginReusableLayer,
} from "../src/components/perspective/pixiScene";

describe("perspective transient layer reuse", () => {
  it("reuses managed graphics after clearing drawing and interaction state", () => {
    const layer = new Container();
    const graphic = acquireGraphics(layer);
    const handler = vi.fn();
    graphic.rect(0, 0, 10, 10).fill(0xffffff);
    graphic.eventMode = "static";
    graphic.cursor = "pointer";
    graphic.hitArea = new Rectangle(0, 0, 10, 10);
    graphic.on("pointerdown", handler);

    beginReusableLayer(layer);
    const reused = acquireGraphics(layer);

    expect(reused).toBe(graphic);
    expect(reused.eventMode).toBe("none");
    expect(reused.cursor).toBe("default");
    expect(reused.hitArea).toBeNull();
    expect(reused.listenerCount("pointerdown")).toBe(0);
    reused.destroy();
    layer.destroy();
  });

  it("reuses text primitives but destroys unmanaged interactive graphics", () => {
    const layer = new Container();
    const label = acquireText(layer);
    label.text = "MEASURE";
    const unmanaged = new Graphics();
    layer.addChild(unmanaged);

    beginReusableLayer(layer);
    const reusedLabel = acquireText(layer);

    expect(reusedLabel).toBe(label);
    expect(unmanaged.destroyed).toBe(true);
    reusedLabel.destroy();
    layer.destroy();
  });
});
