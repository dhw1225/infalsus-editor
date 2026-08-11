import { describe, expect, it } from "vitest";
import {
  PERSPECTIVE_THEME,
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
});
