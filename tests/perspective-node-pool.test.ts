import type { Container as ContainerType } from "pixi.js";
import { beforeAll, describe, expect, it } from "vitest";
import type { VisualNode } from "../src/components/perspective/pixiScene";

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
  ({ Container } = await import("pixi.js"));
  ({ PerspectiveNodePool } = await import("../src/components/perspective/perspectiveNodePool"));
});

describe("PerspectiveNodePool", () => {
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
