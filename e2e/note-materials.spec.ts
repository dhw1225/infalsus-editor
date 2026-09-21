import { expect, test } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { waitForSceneReady } from "./helpers/scene-ready";
import { createPerspectiveLayout, createPerspectiveFlickShape, skyPoint, parseNativeChart, rationalToNumber, parseRationalInput } from "../src/core";
import { readFile } from "node:fs/promises";

test.use({ launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } });

// Synthetic original charts: paired notes and a spanning note never occupy the same row.
const studies = {
  taps: [
    "tap(80,1,1)", "tap(80,1,2)", "tap(80,1,4)",
    "tap(240,2,1)", "tap(440,3,1)", "tap(750,4,1)",
    "tap(160,1,0)", "tap(160,1,5)", "tap(1150,1,2)",
  ],
  holds: [
    "hold(80,1,1,330)", "hold(80,2,1,470)",
    "hold(80,3,2,600)", "tap(550,1,1)",
    "hold(140,0,1,560)", "hold(140,5,1,700)",
    "hold(950,1,3,750)",
  ],
  flicks: [
    "flick(90,16,64,28,16)", "flick(90,48,64,28,4)",
    "flick(290,16,64,8,16)", "flick(290,48,64,8,4)",
    "flick(500,2,64,4,16)", "flick(500,62,64,4,4)",
    "flick(800,16,64,24,16)", "flick(800,48,64,24,4)",
    "flick(1250,32,64,48,16)",
    "skyarea(0,32,64,56,32,64,56,0,0,1300,0)",
  ],
};

for (const renderer of ["canvas", "webgl"] as const) {
  test.describe(`note materials ${renderer}`, () => {
    test("selects a short tail beyond its logical span and resizes from the original edge", async ({ page }) => {
      await page.goto(`/?visual-test=1&renderer=${renderer}&visual-time-us=0`);
      await page.getByRole("button", { name: "导入原生谱面" }).click();
      await page.locator('input[type="file"][accept=".spc,.txt,text/plain"]').setInputFiles({
        name: "Narrow Flick.spc", mimeType: "text/plain",
        buffer: Buffer.from("chart(120,4)\nflick(90,16,64,4,16)\nflick(90,48,64,4,4)"),
      });
      await page.getByRole("dialog").getByRole("combobox").selectOption("forbidden");
      await page.getByRole("dialog").getByRole("button", { name: "导入并创建工程" }).click();
      const stage = page.getByTestId("perspective-editor");
      await waitForSceneReady(stage);
      const box = (await stage.boundingBox())!;
      const layout = createPerspectiveLayout(box.width, box.height);
      const depth = 90_000 / Number(await stage.getAttribute("data-visible-end-us"));
      const shape = createPerspectiveFlickShape(layout, 14 / 64, 18 / 64, depth, "left");
      const capPoint = {
        x: shape.base[4].x,
        y: (shape.base[4].y + shape.terminalCenter.y) / 2,
      };
      expect(capPoint.x).toBeGreaterThan(skyPoint(layout, 18 / 64, depth).x);
      await stage.click({ position: capPoint });
      await expect(page.locator(".note-chip.flick")).toBeVisible();
      const width = page.locator(".inspector-panel .field-row").filter({ hasText: /^宽度/ }).locator("input");
      await expect(width).toHaveValue("1/16");
      await expect(stage).toHaveAttribute("data-active-width-handles", "2");
      await page.getByLabel("吸附").uncheck();
      const edge = skyPoint(layout, 18 / 64, depth);
      const target = skyPoint(layout, 0.4, depth);
      await stage.hover({ position: edge });
      await expect.poll(() => stage.locator("canvas").evaluate(canvas => getComputedStyle(canvas).cursor)).toBe("ew-resize");
      await page.mouse.down();
      await page.mouse.move(box.x + target.x, box.y + target.y, { steps: 4 });
      await page.mouse.up();
      expect(rationalToNumber(parseRationalInput(await width.inputValue()))).toBeGreaterThan(1 / 16);
      await page.keyboard.press("Control+z");
      await stage.click({ position: skyPoint(layout, 0.25, depth) });
      await expect(width).toHaveValue("1/16");
      await page.keyboard.press("Control+y");
      await stage.click({ position: skyPoint(layout, 0.25, depth) });
      expect(rationalToNumber(parseRationalInput(await width.inputValue()))).toBeGreaterThan(1 / 16);
    });
    test("preserves editing at DPR 2, clipped holds and compact focus layout", async ({ browser }) => {
      test.setTimeout(90_000);
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
      const page = await context.newPage();
      try {
        await page.emulateMedia({ reducedMotion: "reduce" });
        await page.goto(`/?visual-test=1&renderer=${renderer}&visual-time-us=400000&visual-resolution=2`);
        await page.getByRole("button", { name: "导入原生谱面" }).click();
        await page.locator('input[type="file"][accept=".spc,.txt,text/plain"]').setInputFiles({
          name: "Clipped notes.spc", mimeType: "text/plain",
          buffer: Buffer.from([
            "chart(120,4)", "hold(0,1,1,2500)", "hold(0,2,1,1000)", "hold(0,3,2,1800)",
            "hold(0,0,1,2000)", "hold(0,5,1,2200)",
            "flick(490,16,64,28,16)", "flick(490,48,64,28,4)",
          ].join("\n")),
        });
        await page.getByRole("dialog").getByRole("combobox").selectOption("forbidden");
        await page.getByRole("dialog").getByRole("button", { name: "导入并创建工程" }).click();
        await page.locator(".time-field input").fill("0.400");
        await page.locator(".time-field input").press("Enter");
        const stage = page.getByTestId("perspective-editor");
        await waitForSceneReady(stage);
        await expect(stage).toHaveAttribute("data-visible-note-heads", "2");
        const box = (await stage.boundingBox())!;
        const point = skyPoint(createPerspectiveLayout(box.width, box.height), 0.25, 0.054);
        await stage.hover({ position: point });
        await expect(stage).toHaveScreenshot(`${renderer}-hover-clipped-dpr2.png`, { animations: "disabled", maxDiffPixels: 1000 });
        await stage.click({ position: point });
        await expect(page.locator(".note-chip.flick")).toBeVisible();
        const width = page.locator(".inspector-panel .field-row").filter({ hasText: /^宽度/ }).locator("input");
        await width.fill("3/8");
        await width.press("Enter");
        await expect(width).toHaveValue("3/8");
        await page.keyboard.press("Tab");
        await page.keyboard.press("Control+z");
        await page.keyboard.press("Control+y");
        await stage.click({ position: point });
        await expect(width).toHaveValue("3/8");
        await expect(stage).toHaveScreenshot(`${renderer}-selected-dpr2.png`, { animations: "disabled", maxDiffPixels: 1000 });

        const prior = await waitForSceneReady(stage);
        await page.keyboard.press("F10");
        await waitForSceneReady(stage, prior.version);
        const focused = await waitForSceneReady(stage);
        await page.setViewportSize({ width: 960, height: 640 });
        await waitForSceneReady(stage, focused.version);
        await expect(stage).toHaveScreenshot(`${renderer}-compact-focus-dpr2.png`, { animations: "disabled", maxDiffPixels: 1000 });
        const downloadPromise = page.waitForEvent("download");
        await page.getByRole("button", { name: /^保存/ }).click();
        const download = await downloadPromise;
        const portable = JSON.parse(await readFile((await download.path())!, "utf8"));
        const chart = parseNativeChart(portable.charts.forbidden, "forbidden").chart;
        expect(chart.notes).toHaveLength(7);
        const left = chart.notes.find(note => note.type === "flick" && note.direction === "left");
        expect(left?.type).toBe("flick");
        if (left?.type === "flick") expect(rationalToNumber(left.width)).toBe(3 / 8);
      } finally {
        await context.close();
      }
    });
    test("compares near, middle and distant original note materials", async ({ page }, testInfo) => {
      test.setTimeout(120_000);
      await page.emulateMedia({ reducedMotion: "reduce" });
      for (const [name, rows] of Object.entries(studies)) {
        await page.goto(`/?visual-test=1&renderer=${renderer}&visual-time-us=0&visual-seed=0.417239&visual-resolution=1`);
        await page.getByRole("button", { name: "导入原生谱面" }).click();
        await page.locator('input[type="file"][accept=".spc,.txt,text/plain"]').setInputFiles({
          name: `Note ${name}.spc`, mimeType: "text/plain",
          buffer: Buffer.from(["chart(120,4)", ...rows].join("\n")),
        });
        const dialog = page.getByRole("dialog");
        await dialog.getByRole("combobox").selectOption("forbidden");
        await dialog.getByRole("button", { name: "导入并创建工程" }).click();
        const stage = page.getByTestId("perspective-editor");
        await waitForSceneReady(stage);
        await expect(stage).toHaveAttribute("data-renderer", renderer);
        const file = `${renderer}-${name}.png`;
        if (process.env.NOTE_ARTIFACT_DIR) {
          await mkdir(process.env.NOTE_ARTIFACT_DIR, { recursive: true });
          await stage.screenshot({ path: path.join(process.env.NOTE_ARTIFACT_DIR, file) });
        } else {
          await expect(stage).toHaveScreenshot(file, { animations: "disabled", maxDiffPixels: 1000 });
        }
        await testInfo.attach(file, { body: await stage.screenshot(), contentType: "image/png" });
        if (!process.env.NOTE_ARTIFACT_DIR) {
          await expect(page.locator(".timeline-surface")).toHaveScreenshot(`${renderer}-${name}-timeline.png`, {
            animations: "disabled", maxDiffPixels: 1000,
          });
        }
        // Reload without carrying the recovery snapshot into the next study.
        await page.evaluate(() => localStorage.clear());
      }
    });
  });
}
