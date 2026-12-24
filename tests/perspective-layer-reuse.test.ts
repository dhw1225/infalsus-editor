import { Container, Graphics, Rectangle, Text } from "pixi.js";
import { describe, expect, it, vi } from "vitest";
import {
  acquireGraphics,
  acquireText,
  addEditorLayers,
  beginReusableLayer,
  createEditorLayers,
} from "../src/components/perspective/pixiScene";
import { renderJudgementLines } from "../src/components/perspective/staticTrackRenderer";
import { createPerspectiveLayout } from "../src/core";

describe("perspective transient layer reuse", () => {
  it.each([[640, 270], [960, 404], [1068, 626], [2160, 1166], [2560, 1328]])(
    "keeps judgement readouts clear of the projected strip at %i × %i",
    (width, height) => {
      const stage = new Container();
      const layers = createEditorLayers();
      addEditorLayers(stage, layers);
      const layout = createPerspectiveLayout(width, height);
      renderJudgementLines(layers, layout, width, 240_000);
      const strips = layers.overlay.children.filter((item): item is Graphics => item instanceof Graphics);
      const labels = layers.overlay.children.filter((item): item is Text => item instanceof Text);
      const ground = labels.find((label) => label.text === "GROUND")!;
      const clock = labels.find((label) => label.text === "240 ms")!;
      expect(strips.length).toBeGreaterThan(0);
      expect(ground.y).toBeGreaterThan(Math.max(...strips.map((strip) => strip.getLocalBounds().maxY)));
      expect(ground.y + 16).toBeLessThan(layout.viewport.y + layout.viewport.height);
      expect(clock.y).toBe(ground.y);
      expect(clock.anchor.x).toBe(1);
      expect(labels.find((label) => label.text === "SKY")!.y).toBeLessThan(layout.skyJudgeY);
      stage.destroy({ children: true });
    },
  );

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
