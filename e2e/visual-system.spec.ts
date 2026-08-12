import { expect, test, type Page } from "@playwright/test";
import { createPerspectiveLayout, groundLaneCoordinatePoint, skyPoint } from "../src/core";
import { waitForSceneReady } from "./helpers/scene-ready";

const SNAPSHOT_OPTIONS = { animations: "disabled", maxDiffPixels: 1_000, timeout: 15_000 } as const;

async function forceStableCanvas(page: Page) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (contextId, options) {
      if (contextId === "webgl" || contextId === "webgl2") return null;
      return originalGetContext.call(this, contextId, options);
    };
  });
}

test("captures the professional shell and game canvas states", async ({ page }) => {
  test.setTimeout(90_000);
  await forceStableCanvas(page);
  await page.goto("/");
  await expect(page).toHaveScreenshot("welcome-1440x900.png", SNAPSHOT_OPTIONS);

  await page.getByRole("button", { name: "新建工程" }).click();
  await page.getByRole("dialog").getByLabel("工程名").fill("Visual System Test");
  await expect(page).toHaveScreenshot("project-dialog-1440x900.png", SNAPSHOT_OPTIONS);
  await page.getByRole("dialog").getByRole("button", { name: "创建工程" }).click();

  const viewport = page.getByTestId("perspective-editor");
  await expect(viewport.locator("canvas")).toBeVisible();
  await expect(viewport).toHaveAttribute("data-renderer", "canvas");
  await waitForSceneReady(viewport);
  await expect(page).toHaveScreenshot("empty-editor-1440x900.png", SNAPSHOT_OPTIONS);

  await page.getByRole("button", { name: "关于" }).click();
  await expect(page.getByRole("dialog")).toContainText("非官方社区制谱工具");
  await expect(page).toHaveScreenshot("about-1440x900.png", SNAPSHOT_OPTIONS);
  await page.getByRole("button", { name: "关闭" }).click();

  await page.getByRole("button", { name: "视图" }).click();
  await expect(page.getByRole("dialog", { name: "视图" })).toBeVisible();
  await expect(page).toHaveScreenshot("view-popover-1440x900.png", SNAPSHOT_OPTIONS);
  await page.keyboard.press("Escape");

  const box = await viewport.boundingBox();
  expect(box).not.toBeNull();
  const layout = createPerspectiveLayout(box!.width, box!.height);
  await page.getByLabel("吸附").uncheck();
  await page.getByText("Tap", { exact: true }).click();
  await viewport.click({ position: groundLaneCoordinatePoint(layout, 1.5, 0.28) });
  await page.getByText("Hold", { exact: true }).click();
  await viewport.click({ position: groundLaneCoordinatePoint(layout, 4.5, 0.48) });
  await page.getByText("右 Flick", { exact: true }).click();
  await viewport.click({ position: skyPoint(layout, 0.72, 0.58) });
  await expect(viewport).toHaveAttribute("data-visible-note-heads", "3");
  await waitForSceneReady(viewport);
  await expect(page).toHaveScreenshot("complete-editor-1440x900.png", SNAPSHOT_OPTIONS);

  await page.getByText("SkyArea", { exact: true }).click();
  await viewport.click({ position: skyPoint(layout, 0.5, 0.42) });
  await expect(viewport).toHaveAttribute("data-visible-skyarea-segments", "1");
  await waitForSceneReady(viewport);
  await expect(page).toHaveScreenshot("selected-skyarea-1440x900.png", SNAPSHOT_OPTIONS);

  await page.locator('input[type="file"][accept=".json,.ifproj.json"]').setInputFiles({
    name: "damaged.ifproj.json",
    mimeType: "application/json",
    buffer: Buffer.from("{damaged json", "utf8"),
  });
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await expect(page).toHaveScreenshot("error-state-1440x900.png", SNAPSHOT_OPTIONS);
});

test("keeps low-frequency controls reachable at 1024 by keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await forceStableCanvas(page);
  await page.goto("/");
  await page.getByRole("button", { name: "新建工程" }).click();
  await page.getByRole("dialog").getByLabel("工程名").fill("Compact Shell Test");
  await page.getByRole("dialog").getByRole("button", { name: "创建工程" }).click();
  const compactViewport = page.getByTestId("perspective-editor");
  await expect(compactViewport.locator("canvas")).toBeVisible();
  await waitForSceneReady(compactViewport);

  const viewButton = page.getByRole("button", { name: "视图" });
  await viewButton.focus();
  await expect(viewButton).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "GROUND 网格" })).toBeVisible();
  expect(await page.locator(".topbar").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await expect(page).toHaveScreenshot("compact-shell-1024x768.png", SNAPSHOT_OPTIONS);
});

test("restores a browser autosave after confirmation", async ({ page }) => {
  await forceStableCanvas(page);
  await page.goto("/");
  await page.getByRole("button", { name: "新建工程" }).click();
  await page.getByRole("dialog").getByLabel("工程名").fill("Recovery Test");
  await page.getByRole("dialog").getByRole("button", { name: "创建工程" }).click();
  const viewport = page.getByTestId("perspective-editor");
  await expect(viewport.locator("canvas")).toBeVisible();
  await page.getByText("Tap", { exact: true }).click();
  const box = await viewport.boundingBox();
  const layout = createPerspectiveLayout(box!.width, box!.height);
  await viewport.click({ position: groundLaneCoordinatePoint(layout, 2.5, 0.35) });
  await expect.poll(() => page.evaluate(() => localStorage.getItem("infalsus-editor.autosave.v2"))).not.toBeNull();

  page.once("dialog", (dialog) => dialog.accept());
  await page.reload();
  await expect(page.locator(".app-shell")).toBeVisible();
  await expect(page.getByText("Recovery Test", { exact: true })).toBeVisible();
});
