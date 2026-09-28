import "pixi.js/events";
import type { Container as ContainerType } from "pixi.js";
import { beforeAll, describe, expect, it } from "vitest";
import type { VisualNode } from "../src/components/perspective/pixiScene";

let EventBoundary: typeof import("pixi.js").EventBoundary;
let widthHandleHitArea: typeof import("../src/components/perspective/perspectiveFeedbackRenderer").widthHandleHitArea;
let chainHandleVerticalBounds: typeof import("../src/components/perspective/perspectiveFeedbackRenderer").chainHandleVerticalBounds;
let centerHandleHitArea: typeof import("../src/components/perspective/perspectiveFeedbackRenderer").centerHandleHitArea;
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
  ({
    centerHandleHitArea,
    chainHandleVerticalBounds,
    widthHandleHitArea,
  } = await import("../src/components/perspective/perspectiveFeedbackRenderer"));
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

  it("splits crowded SkyArea chain handles between neighbouring screen rows", () => {
    // Rows of a distant chain: start, first join, second join, end, plus the other join side.
    const rows = [184, 102.3, 77.6, 65.7, 77.6];
    const join = chainHandleVerticalBounds(rows, 77.6);
    const end = chainHandleVerticalBounds(rows, 65.7);
    expect(join).toEqual({ top: 77.6 - (77.6 - 65.7) / 3, bottom: 77.6 + (102.3 - 77.6) / 3 });
    expect(end).toEqual({ top: -Infinity, bottom: 65.7 + (77.6 - 65.7) / 3 });
    // The middle third between two rows stays free for the segment body.
    expect(end.bottom).toBeLessThan(71);
    expect(join.top).toBeGreaterThan(72);
    const joinArea = widthHandleHitArea({ x: 544.3, y: 77.6 }, 533.1, "right", join);
    const endArea = widthHandleHitArea({ x: 541.4, y: 65.7 }, 533.1, "right", end);
    expect(joinArea.contains(544.3, 77.6)).toBe(true);
    expect(endArea.contains(541.4, 65.7)).toBe(true);
    expect(endArea.contains(544.3, 77.6)).toBe(false);
    expect(joinArea.contains(541.4, 65.7)).toBe(false);
    // A lone point keeps the default 26 px row.
    expect(widthHandleHitArea({ x: 10, y: 50 }, 0, "right", chainHandleVerticalBounds([50], 50)).height).toBe(26);
  });

  it("gives each side of a SkyArea join its own half of the row", () => {
    const point = { x: 120, y: 80 };
    const upper = widthHandleHitArea(point, 100, "right", undefined, "upper");
    const lower = widthHandleHitArea(point, 100, "right", undefined, "lower");
    expect(upper.contains(120, 75)).toBe(true);
    expect(upper.contains(120, 85)).toBe(false);
    expect(lower.contains(120, 85)).toBe(true);
    expect(lower.contains(120, 75)).toBe(false);
    // The halves meet on the row without overlapping.
    expect(upper.y + upper.height).toBe(80);
    expect(lower.y).toBe(80);
    // Neighbouring rows still clip a half.
    expect(widthHandleHitArea(point, 100, "right", { top: 76, bottom: Infinity }, "upper").height).toBe(4);
  });

  it("keeps a SkyArea centre handle between its width handles", () => {
    const wide = centerHandleHitArea({ x: 100, y: 50 }, 40, 160);
    expect(wide).toMatchObject({ x: 93, y: 41, width: 14, height: 18 });
    const narrow = centerHandleHitArea({ x: 100, y: 50 }, 94, 106);
    const left = widthHandleHitArea({ x: 94, y: 50 }, 100, "left");
    const right = widthHandleHitArea({ x: 106, y: 50 }, 100, "right");
    expect(narrow.x).toBe(left.x + left.width);
    expect(narrow.x + narrow.width).toBe(right.x);
    expect(narrow.contains(100, 50)).toBe(true);
    expect(left.contains(100, 50) || right.contains(100, 50)).toBe(false);
    const lower = centerHandleHitArea({ x: 100, y: 50 }, 40, 160, undefined, "lower");
    expect(lower).toMatchObject({ y: 50, height: 9 });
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
