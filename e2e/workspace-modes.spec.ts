import { expect, test, type Locator, type Page } from "@playwright/test";
import { createPerspectiveLayout, groundLaneCoordinatePoint } from "../src/core";
import { waitForSceneReady } from "./helpers/scene-ready";

const SNAPSHOT_OPTIONS = { animations: "disabled", maxDiffPixels: 1_000, timeout: 15_000 } as const;
async function expectCameraGeometry(viewport: Locator) {
  const angle = Number(await viewport.getAttribute("data-side-bank-angle"));
  expect(angle).toBeGreaterThan(31);
  expect(angle).toBeLessThan(33);
  const frameWidth = Number(await viewport.getAttribute("data-playfield-width"));
  const frameHeight = Number(await viewport.getAttribute("data-playfield-height"));
  expect(frameWidth / frameHeight).toBeCloseTo(16 / 9, 8);
}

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

async function createProject(page: Page, name: string) {
  await page.goto("/?visual-test=1&renderer=canvas&visual-resolution=1");
  await page.getByRole("button", { name: "新建工程" }).click();
  await page.getByRole("dialog").getByLabel("工程名").fill(name);
  await page.getByRole("dialog").getByRole("button", { name: "创建工程" }).click();
  const viewport = page.getByTestId("perspective-editor");
  await expect(viewport.locator("canvas")).toBeVisible();
  await expect(viewport).toHaveAttribute("data-renderer", "canvas");
  await expect(viewport).toHaveAttribute("data-filter-count", "0");
  await expect(viewport).toHaveAttribute("data-surface-mesh-count", "0");
  await waitForSceneReady(viewport);
  return viewport;
}

test("switches between editing and immersive layouts without changing editor state", async ({ page }) => {
  await forceStableCanvas(page);
  const viewport = await createProject(page, "Focus Workspace Test");
  await page.getByLabel("吸附").uncheck();
  await page.getByText("Tap", { exact: true }).click();
  const initialBox = await viewport.boundingBox();
  expect(initialBox).not.toBeNull();
  const initialScene = await waitForSceneReady(viewport);
  await expectCameraGeometry(viewport);
  const layout = createPerspectiveLayout(initialBox!.width, initialBox!.height);
  await viewport.click({ position: groundLaneCoordinatePoint(layout, 2.5, 0.34) });
  await expect(viewport).toHaveAttribute("data-visible-note-heads", "1");
  await expect(page.locator(".note-chip.tap")).toHaveText("TAP");

  await page.getByRole("button", { name: "定时工具" }).click();
  await expect(page.locator(".timeline-tap-tempo-group")).toBeVisible();
  await page.getByRole("button", { name: "进入沉浸模式" }).click();
  await expect(page.locator(".app-shell")).toHaveAttribute("data-workspace-mode", "focus");
  await expect(page.locator(".workspace-tools-panel")).toBeHidden();
  await expect(page.locator(".workspace-inspector-panel")).toBeHidden();
  await expect(page.locator(".topbar-secondary")).toBeHidden();
  await expect(page.locator(".timeline-surface")).toBeHidden();
  await expect(page.locator(".timeline-tap-tempo-group")).toBeHidden();
  await expect(page.locator(".timeline-controls")).toHaveCSS("height", "32px");
  const focusScene = await waitForSceneReady(viewport, initialScene.version);
  await expectCameraGeometry(viewport);
  const focusBox = await viewport.boundingBox();
  expect(focusBox!.width).toBeGreaterThan(initialBox!.width);
  expect(focusBox!.height).toBeGreaterThan(initialBox!.height);
  const focusLayout = createPerspectiveLayout(focusScene.clientWidth, focusScene.clientHeight);
  await expect.poll(async () => Number(await viewport.getAttribute("data-ground-far-y")))
    .toBeCloseTo(focusLayout.farGroundY, 5);
  await expect(viewport).toHaveAttribute("data-visible-note-heads", "1");
  await expect(page).toHaveScreenshot("focus-editor-1440x900.png", SNAPSHOT_OPTIONS);

  await page.keyboard.press("F10");
  await expect(page.locator(".app-shell")).toHaveAttribute("data-workspace-mode", "edit");
  await expect(page.locator(".timeline-tap-tempo-group")).toBeVisible();
  await page.getByRole("button", { name: "属性", exact: true }).click();
  await expect(page.locator(".note-chip.tap")).toBeVisible();
  await expect(page.locator(".note-chip.tap")).toHaveText("TAP");
  await expect(viewport).toHaveAttribute("data-visible-note-heads", "1");
});

test("uses blocking, keyboard-dismissible drawers at the minimum window size", async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 640 });
  await forceStableCanvas(page);
  await createProject(page, "Minimum Workspace Test");

  const mainToolbar = page.locator(".topbar-main");
  const secondaryToolbar = page.locator(".topbar-secondary");
  await expect(mainToolbar.getByRole("button", { name: "导入音频", exact: true })).toBeVisible();
  await expect(mainToolbar.getByRole("button", { name: "导入曲绘", exact: true })).toBeVisible();
  await expect(secondaryToolbar.getByRole("button", { name: "GROUND 网格" })).toBeVisible();
  await expect(secondaryToolbar.getByRole("button", { name: "SKY 网格" })).toBeVisible();
  await expect(secondaryToolbar.getByRole("button", { name: "进入沉浸模式" })).toBeVisible();
  expect(await page.locator(".topbar").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);

  const toolsTrigger = page.getByRole("button", { name: "工具", exact: true });
  await toolsTrigger.click();
  const toolsDrawer = page.getByRole("dialog", { name: "制谱工具" });
  await expect(toolsDrawer).toBeVisible();
  await expect(toolsDrawer).toBeFocused();
  await expect(page.locator(".editor-center")).toHaveAttribute("inert", "");
  await expect(page.locator(".workspace")).toHaveAttribute("data-canvas-interaction", "blocked");
  await page.keyboard.press("Tab");
  await expect.poll(() => toolsDrawer.evaluate((drawer) => drawer.contains(document.activeElement)))
    .toBe(true);
  await page.keyboard.press("Shift+Tab");
  await expect.poll(() => toolsDrawer.evaluate((drawer) => drawer.contains(document.activeElement)))
    .toBe(true);
  await page.keyboard.press("Escape");
  await expect(toolsDrawer).toBeHidden();
  await expect(toolsTrigger).toBeFocused();

  const inspectorTrigger = page.getByRole("button", { name: "检查器", exact: true });
  await inspectorTrigger.click();
  await expect(page.getByRole("dialog", { name: "属性检查器" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(inspectorTrigger).toBeFocused();

  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await expect(page).toHaveScreenshot("minimum-shell-960x640.png", SNAPSHOT_OPTIONS);
});

test("implements roving keyboard navigation for difficulty tabs", async ({ page }) => {
  await forceStableCanvas(page);
  await createProject(page, "Difficulty Keyboard Test");
  await page.getByRole("button", { name: "＋ 添加难度" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox").selectOption("ultimate");
  await dialog.getByRole("button", { name: "添加难度", exact: true }).click();

  const minimal = page.getByRole("tab", { name: "MINIMAL" });
  const ultimate = page.getByRole("tab", { name: "ULTIMATE" });
  await expect(ultimate).toHaveAttribute("aria-selected", "true");
  await expect(ultimate).toHaveAttribute("tabindex", "0");
  await ultimate.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(minimal).toBeFocused();
  await expect(minimal).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel", { name: "MINIMAL" }))
    .toHaveAttribute("aria-labelledby", "difficulty-tab-minimal");
  await page.keyboard.press("End");
  await expect(ultimate).toBeFocused();
  await page.keyboard.press("Home");
  await expect(minimal).toBeFocused();
});

test.describe("high-density responsive canvas", () => {
  test.use({ deviceScaleFactor: 2 });

  test("reprojects and keeps hit testing accurate across 1440 to 960 resize", async ({ page }) => {
    await forceStableCanvas(page);
    await page.goto("/");
    await page.getByRole("button", { name: "新建工程" }).click();
    await page.getByRole("dialog").getByLabel("工程名").fill("High DPI Resize Test");
    await page.getByRole("dialog").getByRole("button", { name: "创建工程" }).click();
    const viewport = page.getByTestId("perspective-editor");
    await expect(viewport.locator("canvas")).toBeVisible();
    await expect(viewport).toHaveAttribute("data-render-resolution", "2");

    const initialBox = await viewport.boundingBox();
    const initialFarY = createPerspectiveLayout(initialBox!.width, initialBox!.height).farGroundY;
    await expect.poll(async () => Number(await viewport.getAttribute("data-ground-far-y")))
      .toBeCloseTo(initialFarY, 5);
    await expectCameraGeometry(viewport);
    await page.setViewportSize({ width: 960, height: 640 });
    await waitForSceneReady(viewport);
    const compactBox = await viewport.boundingBox();
    const compactFarY = createPerspectiveLayout(compactBox!.width, compactBox!.height).farGroundY;
    await expect.poll(async () => Number(await viewport.getAttribute("data-ground-far-y")))
      .toBeCloseTo(compactFarY, 5);
    await expectCameraGeometry(viewport);
    const canvasMetrics = await viewport.locator("canvas").evaluate((canvas) => ({
      backingWidth: canvas.width,
      backingHeight: canvas.height,
      clientWidth: canvas.clientWidth,
      clientHeight: canvas.clientHeight,
      devicePixelRatio: window.devicePixelRatio,
    }));
    expect(canvasMetrics.devicePixelRatio).toBe(2);
    expect(canvasMetrics.backingWidth).toBeGreaterThan(0);
    expect(canvasMetrics.backingHeight).toBeGreaterThan(0);
    expect(canvasMetrics.clientWidth).toBeGreaterThan(0);
    expect(canvasMetrics.clientHeight).toBeGreaterThan(0);

    await page.setViewportSize({ width: 1440, height: 900 });
    await waitForSceneReady(viewport);
    const box = await viewport.boundingBox();
    const restoredFarY = createPerspectiveLayout(box!.width, box!.height).farGroundY;
    await expect.poll(async () => Number(await viewport.getAttribute("data-ground-far-y")))
      .toBeCloseTo(restoredFarY, 5);
    await expectCameraGeometry(viewport);
    const layout = createPerspectiveLayout(box!.width, box!.height);
    await page.getByText("Tap", { exact: true }).click();
    await viewport.click({ position: groundLaneCoordinatePoint(layout, 3.5, 0.4) });
    await expect(viewport).toHaveAttribute("data-visible-note-heads", "1");
  });
});

for (const scale of [1.25, 1.5]) {
  test.describe(`fractional device scale ${scale}`, () => {
    test.use({ deviceScaleFactor: scale });

    test("keeps the physical buffer, CSS camera and hit targets aligned at odd dimensions", async ({ page }) => {
      await forceStableCanvas(page);
      await page.setViewportSize({ width: 1441, height: 901 });
      await page.goto("/");
      await page.getByRole("button", { name: "新建工程" }).click();
      await page.getByRole("dialog").getByLabel("工程名").fill("Fractional DPI");
      await page.getByRole("button", { name: "创建工程", exact: true }).click();
      const viewport = page.getByTestId("perspective-editor");
      await expect(viewport).toHaveAttribute("data-render-resolution", String(scale));
      const first = await waitForSceneReady(viewport);
      await page.setViewportSize({ width: 1347, height: 797 });
      const resized = await waitForSceneReady(viewport, first.version);
      await expectCameraGeometry(viewport);
      const buffer = await viewport.locator("canvas").evaluate((canvas) => [canvas.width, canvas.height]);
      expect(buffer).toEqual([Math.ceil(resized.width * scale), Math.ceil(resized.height * scale)]);
      const layout = createPerspectiveLayout(resized.width, resized.height);
      await expect.poll(async () => Number(await viewport.getAttribute("data-ground-far-y")))
        .toBeCloseTo(layout.farGroundY, 5);
      await page.getByText("Tap", { exact: true }).click();
      await viewport.click({ position: groundLaneCoordinatePoint(layout, 4.5, 0.25) });
      await expect(viewport).toHaveAttribute("data-visible-note-heads", "1");
      await expect(page.getByLabel("起始轨道", { exact: true })).toHaveValue("4");
    });
  });
}
