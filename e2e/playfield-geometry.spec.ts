import { expect, test } from "@playwright/test";
import { createPerspectiveLayout, groundLaneCoordinatePoint, skyPoint } from "../src/core";
import { waitForSceneReady } from "./helpers/scene-ready";

test.use({ launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } });
const chart = [
  "chart(120,4)", "tap(60,1,0)", "tap(100,1,1)", "tap(160,1,2)",
  "tap(230,1,3)", "tap(320,1,4)", "tap(420,1,5)",
  "hold(600,0,1,500)", "flick(75,16,64,12,16)", "flick(200,48,64,12,4)",
  "skyarea(450,24,64,16,40,64,20,1,2,700,0)",
].join("\n");

for (const renderer of ["canvas", "webgl"] as const) {
  test.describe(renderer, () => {

    test("fits the report geometry, keeps letterboxing inert and reprojects edits", async ({ page }) => {
      test.setTimeout(60_000);
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(`/?visual-test=1&renderer=${renderer}&visual-resolution=1`);
      await page.getByRole("button", { name: "导入原生谱面" }).click();
      await page.locator('input[type="file"][accept=".spc,.txt,text/plain"]').setInputFiles({ name: "Geometry reference.spc", mimeType: "text/plain", buffer: Buffer.from(chart) });
      await page.getByRole("dialog").getByRole("button", { name: "导入并创建工程" }).click();
      const viewport = page.getByTestId("perspective-editor");
      await waitForSceneReady(viewport);
      await expect(viewport).toHaveAttribute("data-renderer", renderer);
      await expect(viewport).toHaveAttribute("data-camera-projection", "physical");
      await expect(viewport).toHaveAttribute("data-camera-gate-fit", "horizontal");
      expect(Number(await viewport.getAttribute("data-camera-effective-fov"))).toBeCloseTo(51.94506284, 7);
      await expect(page.getByText("10 notes", { exact: true })).toBeVisible();
      await page.screenshot({ path: `test-results/playfield-${renderer}.png` });
      const box = (await viewport.boundingBox())!;
      const layout = createPerspectiveLayout(box.width, box.height);
      await page.screenshot({ path: `test-results/playfield-${renderer}-frame.png`, clip: {
        x: box.x + layout.viewport.x, y: box.y + layout.viewport.y,
        width: layout.viewport.width, height: layout.viewport.height,
      } });
      expect(Number(await viewport.getAttribute("data-playfield-width")) / Number(await viewport.getAttribute("data-playfield-height"))).toBeCloseTo(16 / 9, 8);
      const farY = Number(await viewport.getAttribute("data-ground-far-y"));
      expect(Math.abs((farY - layout.viewport.y) / layout.gameplayScale - 113.4592)).toBeLessThan(0.1);
      await page.getByText("Tap", { exact: true }).click();
      const blank = layout.viewport.y > 1 ? { x: box.width / 2, y: 1 } : { x: 1, y: box.height / 2 };
      await viewport.click({ position: blank });
      await expect(page.getByText("10 notes", { exact: true })).toBeVisible();
      await page.getByLabel("吸附").uncheck();
      await viewport.click({ position: groundLaneCoordinatePoint(layout, 0.5, 0.12) });
      await expect(page.getByText("11 notes", { exact: true })).toBeVisible();
      const timeField = page.getByLabel("时间 (ms)", { exact: true });
      const beforeNudge = Number(await timeField.inputValue());
      await page.keyboard.down("ArrowUp");
      await page.waitForTimeout(80);
      await page.keyboard.up("ArrowUp");
      expect(Number(await timeField.inputValue())).toBeGreaterThan(beforeNudge);
      await page.keyboard.press("Control+z");
      await expect(page.getByText("11 notes", { exact: true })).toBeVisible();
      await page.keyboard.press("Control+z");
      await expect(page.getByText("10 notes", { exact: true })).toBeVisible();
      await page.keyboard.press("Control+y");
      await expect(page.getByText("11 notes", { exact: true })).toBeVisible();
      const previousVersion = Number(await viewport.getAttribute("data-scene-layout-version"));
      await page.keyboard.press("F10");
      await expect(page.locator(".app-shell")).toHaveAttribute("data-workspace-mode", "focus");
      await waitForSceneReady(viewport, previousVersion);
      const focusBox = (await viewport.boundingBox())!;
      const focusLayout = createPerspectiveLayout(focusBox.width, focusBox.height);
      await viewport.click({ position: groundLaneCoordinatePoint(focusLayout, 0.5, 0.12) });
      await expect(page.getByText("11 notes", { exact: true })).toBeVisible();
      await page.keyboard.press("F10");
      await expect(page.locator(".app-shell")).toHaveAttribute("data-workspace-mode", "edit");
      await page.setViewportSize({ width: 960, height: 640 });
      await waitForSceneReady(viewport);
      await expect(page.locator("body")).toHaveJSProperty("scrollWidth", 960);
      const compactBox = (await viewport.boundingBox())!;
      const compact = createPerspectiveLayout(compactBox.width, compactBox.height);
      const point = skyPoint(compact, 0.5, 0.05);
      expect(point.x).toBeGreaterThan(compact.viewport.x);
      await page.screenshot({ path: `test-results/playfield-${renderer}-compact.png` });
      expect(errors).toEqual([]);
    });
  });
}
