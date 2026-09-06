import "pixi.js/events";
import type { Container as ContainerType } from "pixi.js";
import { beforeAll, describe, expect, it } from "vitest";
import type { VisualNode } from "../src/components/perspective/pixiScene";

let EventBoundary: typeof import("pixi.js").EventBoundary;
let widthHandleHitArea: typeof import("../src/components/perspective/perspectiveFeedbackRenderer").widthHandleHitArea;
let Container: typeof import("pixi.js").Container;
let PerspectiveNodePool: typeof import("../src/components/perspective/perspectiveNodePool").PerspectiveNodePool;

beforeAll(async () => {
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    value: () => ({
      drawImage() {},
      fillRect() {},
      getImageData: () => null,
      fillStyle: "",
      globalCompositeOperation: "source-over",
    }),
  });

  ({ Container, EventBoundary } = await import("pixi.js"));
  ({ widthHandleHitArea } = await import("../src/components/perspective/perspectiveFeedbackRenderer"));
  ({ PerspectiveNodePool } = await import("../src/components/perspective/perspectiveNodePool"));
});

describe("PerspectiveNodePool", () => {
  it("separates narrow width handles and leaves a body-drag target", () => {
    const left = widthHandleHitArea({ x: 98, y: 50 }, 100, "left");
    const right = widthHandleHitArea({ x: 102, y: 50 }, 100, "right");
    expect(left.contains(98, 50)).toBe(true);
    expect(right.contains(102, 50)).toBe(true);
    expect(left.contains(102, 50)).toBe(false);
    expect(right.contains(98, 50)).toBe(false);
    expect(left.contains(100, 50) || right.contains(100, 50)).toBe(false);
  });
  it("keeps a distant note's decorative outline from swallowing pointer hits", () => {
    const parent = new Container();
    parent.eventMode = "static";
    const nodes = new Map();
    const pool = new PerspectiveNodePool(nodes);
    const node = pool.acquire("thin", "note", "tap", parent, "TAP");
    node.interaction.rect(10, 10, 20, 1).fill({ color: 0xffffff, alpha: 0.001 });
    node.edit.rect(10, 10, 20, 1).stroke({ color: 0xffffff, width: 2 });
    const boundary = new EventBoundary(parent);
    expect(boundary.hitTest(20, 10.5)).toBe(node.interaction);
    parent.destroy({ children: true });
  });

  it("keeps invisible nodes and reuses their graphics for a new object", () => {
    const nodes = new Map<string, VisualNode>();
    const parent: ContainerType = new Container();
    const firstPool = new PerspectiveNodePool(nodes);
    const first = firstPool.acquire("note:first", "first", "tap", parent, "Tap");
    firstPool.releaseInvisible();

    const secondPool = new PerspectiveNodePool(nodes);
    const second = secondPool.acquire("note:second", "second", "tap", parent, "Tap");
    secondPool.releaseInvisible();

    expect(second).toBe(first);
    expect(nodes.has("note:first")).toBe(false);
    expect(nodes.get("note:second")?.container.visible).toBe(true);
  });

  it("bounds retained dormant nodes without destroying visible nodes", () => {
    const nodes = new Map<string, VisualNode>();
    const parent: ContainerType = new Container();
    const firstPool = new PerspectiveNodePool(nodes, 1);
    firstPool.acquire("tap", "tap", "tap", parent, "Tap");
    firstPool.acquire("hold", "hold", "hold", parent, "Hold");
    firstPool.releaseInvisible();

    const secondPool = new PerspectiveNodePool(nodes, 1);
    secondPool.acquire("hold", "hold", "hold", parent, "Hold");
    secondPool.releaseInvisible();

    expect(nodes.size).toBe(1);
    expect(nodes.get("hold")?.container.visible).toBe(true);
  });
});
