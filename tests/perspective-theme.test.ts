import { describe, expect, it } from "vitest";
import {
  CANVAS_PALETTE_TOKENS,
  PERSPECTIVE_THEME,
  createCanvasPalette,
  resolveCanvasPalette,
} from "../src/components/perspective/perspectiveTheme";

describe("CanvasPalette", () => {
  it("resolves supported CSS tokens at the browser boundary and keeps typed fallbacks", () => {
    const element = document.createElement("div");
    element.style.setProperty("--canvas-background", "#112233");
    element.style.setProperty("--canvas-lane", "#aabbcc");
    element.style.setProperty("--canvas-selected", "not-a-color");
    document.body.appendChild(element);

    const palette = resolveCanvasPalette(element);
    expect(palette.background).toBe(0x112233);
    expect(palette.lane).toBe(0xaabbcc);
    expect(palette.selected).toBe(PERSPECTIVE_THEME.selected);
    expect(palette.skyArea).toBe(PERSPECTIVE_THEME.skyArea);
    element.remove();
  });

  it("resolves every palette field and accepts safe CSS color forms", () => {
    const element = document.createElement("div");
    const expected = new Map<keyof typeof CANVAS_PALETTE_TOKENS, number>();
    Object.entries(CANVAS_PALETTE_TOKENS).forEach(([rawKey, token], index) => {
      const key = rawKey as keyof typeof CANVAS_PALETTE_TOKENS;
      const color = 0x102030 + index;
      element.style.setProperty(token, `#${color.toString(16).padStart(6, "0")}`);
      expected.set(key, color);
    });
    element.style.setProperty("--canvas-background", "#123");
    element.style.setProperty("--canvas-lane", "rgb(17, 34, 51)");
    expected.set("background", 0x112233);
    expected.set("lane", 0x112233);
    document.body.appendChild(element);

    const palette = resolveCanvasPalette(element);
    for (const [key, color] of expected) expect(palette[key]).toBe(color);
    element.remove();
  });

  it("creates isolated immutable palettes without changing the defaults", () => {
    const first = createCanvasPalette({ lane: 0x010203 });
    const second = createCanvasPalette({ lane: 0x040506 });

    expect(first).not.toBe(second);
    expect(Object.isFrozen(first)).toBe(true);
    expect(first.lane).toBe(0x010203);
    expect(second.lane).toBe(0x040506);
    expect(PERSPECTIVE_THEME.lane).toBe(0xc3fef9);
    expect(() => Object.assign(first, { lane: 0xffffff })).toThrow(TypeError);
  });
});
