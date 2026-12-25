import { test, expect, type Page } from "@playwright/test";
import { advance, button, controlledClock, imports, launch, mouseAt, openSetup, seedPreferences } from "./helpers/playtest";

test.use({ launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } });
const displays = [[960, 640], [1024, 768], [1280, 720], [1366, 768], [1440, 900],
  [1920, 1080], [2560, 1440], [2560, 1080]] as const;
type Stage = "setup" | "settings" | "input" | "play" | "pause" | "overall" | "details";
const boxes: Record<Stage, string> = {
  setup: ".pt-config, .pt-start, .pt-top, .pt-song, .pt-camera, .pt-guide, .pt-practice, .pt-range, .pt-ruler, .pt-presets, .pt-jumps, .pt-repeat",
  settings: "[role=dialog], [role=dialog] footer",
  input: "[role=dialog], [role=dialog] footer, .pt-input-check, .pt-check-stats, .pt-check-rail",
  play: ".pt-hud, .pt-key-hints kbd, .pt-now, .pt-pace, .pt-total, .pt-run-badge, .pt-hud-actions",
  pause: "[role=dialog], .pt-pause .ui-button",
  overall: ".pt-result, .pt-overview, .pt-achievement, .pt-distribution, .pt-distribution button, .pt-jacket, .pt-result footer",
  details: ".pt-result, .pt-records, .pt-filters, .pt-detail, .pt-result footer",
};

// Also resize while pressed and paused: cursor geometry must follow CSS pixels, not the backing-store size.
async function check(page: Page, stage: Stage, scale: number, backend: string) {
  for (const [width, height] of scale === 1 ? displays : [displays[0], displays[4]]) {
    await page.setViewportSize({ width, height });
    await advance(page, 0);
    const tag = [backend, scale, stage, width + "x" + height].join("-");
    if (stage === "play") {
      await expect.poll(() => page.locator(".pt-field canvas").evaluate((node: HTMLCanvasElement) =>
        [node.width, node.height])).toEqual([Math.ceil(width * scale), Math.ceil(height * scale)]);
      await mouseAt(page, .36);
      const x = await page.locator(".pt-field").getAttribute("data-cursor");
      expect(Math.abs(Number(x) - .36), tag).toBeLessThan(.002);
      const hud = (await page.locator(".pt-hud").boundingBox())!;
      expect(hud.width / hud.height, tag).toBeCloseTo(16 / 9, 2);
      expect(hud.x * 2 + hud.width, tag).toBeCloseTo(width, 0);
      expect(hud.y * 2 + hud.height, tag).toBeCloseTo(height, 0);
      await expect(page.locator(".pt-key-hints kbd")).toHaveCount(6);
      await expect(page.locator(".pt-field")).toHaveAttribute("data-holds", "1");
    }
    const faults = await page.evaluate((selector) => {
      const failures: string[] = [];
      for (const node of document.querySelectorAll<HTMLElement>(selector)) {
        const b = node.getBoundingClientRect();
        if (b.left < -1 || b.right > innerWidth + 1 || b.top < -1 || b.bottom > innerHeight + 1 || !b.width || !b.height)
          failures.push(node.className + " clipped at " + JSON.stringify(b));
        if (node.scrollWidth > node.clientWidth + 2)
          failures.push(node.className + " overflows " + node.scrollWidth + " > " + node.clientWidth);
      }
      if (document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight)
        failures.push("page overflow");
      return failures;
    }, boxes[stage]);
    if (process.env.PLAYTEST_REVIEW_DIR && (stage === "play" || scale === 1 && backend === "canvas")) {
      await page.screenshot({ path: process.env.PLAYTEST_REVIEW_DIR + "/" + tag + ".png", scale: "css" });
    }
    expect.soft(faults, tag).toEqual([]);
  }
}

for (const backend of ["canvas", "webgl"]) for (const scale of [1, 1.25, 1.5, 2]) {
  test.describe(backend + " at " + scale * 100 + "%", () => {
    test.use({ deviceScaleFactor: scale });
    test("fits the viewport and realigns input after resizing", async ({ page }) => {
      test.setTimeout(140_000);
      await controlledClock(page);
      await seedPreferences(page);
      const url = "/?visual-test=1&renderer=" + backend + "&visual-resolution=" + scale;
      await imports(page, undefined, "长曲名测试 · Ten Thousand Hours of Chart Editing — A Very Long Subtitle", url);
      await openSetup(page);
      await expect(page.locator(".pt-song h1")).toContainText("长曲名测试");
      await expect(page.locator(".pt-shell")).toHaveAttribute("data-backend", backend);
      await expect(page.locator(".pt-field")).toHaveAttribute("data-render-resolution", String(scale));
      await check(page, "setup", scale, backend);
      await button(page, "试玩设置").click();
      await check(page, "settings", scale, backend);
      await button(page, "输入检查").click();
      await check(page, "input", scale, backend);
      await button(page, "取消").click();
      await launch(page);
      await advance(page, 2800);
      await page.keyboard.down("s");
      await advance(page, 100);
      await check(page, "play", scale, backend);
      await page.keyboard.press("Escape");
      await page.keyboard.up("s");
      await expect(page.locator(".pt-shell")).toHaveAttribute("data-phase", "paused");
      await check(page, "pause", scale, backend);
      await button(page, "继续试玩").click();
      await expect(page.locator(".pt-shell")).toHaveAttribute("data-phase", "resuming");
      await advance(page, 5400);
      await expect(page.locator(".pt-overview")).toBeVisible();
      await check(page, "overall", scale, backend);
      await button(page, "判定记录").click();
      await page.getByLabel("音符筛选").selectOption("sky");
      await expect(page.locator(".pt-trace")).toBeVisible();
      await check(page, "details", scale, backend);
    });
  });
}
