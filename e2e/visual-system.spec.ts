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

async function waitForWelcome(page: Page) {
  const mark = page.locator(".welcome-heading .brand-mark");
  await expect(mark).toHaveAttribute("src", "/app-icon.svg");
  await mark.evaluate((icon: HTMLImageElement) => icon.decode());
  await expect(page.locator(".welcome-art .studio-art")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

test("keeps the desktop welcome actions in view and in tab order at minimum size", async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 640 });
  await page.addInitScript(() => {
    Object.assign(window, { __TAURI_INTERNALS__: { invoke: async () => null } });
  });
  await page.goto("/");
  await waitForWelcome(page);
  await expect(page.locator(".welcome-edition")).toContainText("桌面版");
  await expect(page.getByText("project.ifproj.json")).toBeVisible();
  await expect(page).toHaveScreenshot("welcome-desktop-960x640.png", SNAPSHOT_OPTIONS);

  for (const name of ["关于", "新建工程", "打开工程 JSON", "导入原生谱面", "导入便携工程"]) {
    const action = page.getByRole("button", { name, exact: true });
    await expect(action).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Tab");
    await expect(action).toBeFocused();
  }

  for (const [width, height] of [[960, 640], [1121, 640], [1440, 900], [1920, 920], [2560, 1440]]) {
    await page.setViewportSize({ width, height });
    const content = await page.locator(".welcome-content").boundingBox();
    const art = await page.locator(".welcome-art").boundingBox();
    expect(art!.x).toBeGreaterThanOrEqual(content!.x + content!.width);
    expect(art!.width).toBeGreaterThan(0);
  }
});

test("keeps the welcome screen usable in narrow and zoomed browser windows", async ({ page }) => {
  await page.goto("/");
  await waitForWelcome(page);
  await expect(page.locator('link[rel="icon"]')).toHaveAttribute("href", "/app-icon.svg");
  const welcome = page.locator(".welcome-screen");
  const actions = page.getByRole("region", { name: "开始创作" });
  const windows = [
    [901, 421], [820, 427], [640, 427], [620, 427], [480, 320],
    [390, 844], [320, 480], [320, 568],
  ];
  for (const [width, height] of windows) {
    await page.setViewportSize({ width, height });
    await expect(actions).toBeInViewport({ ratio: 1 });
    expect(await welcome.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
    if (width < 400) {
      const art = await page.locator(".studio-art").boundingBox();
      const content = await actions.boundingBox();
      expect(art!.height).toBeGreaterThan(0);
      expect(art!.y + art!.height).toBeLessThanOrEqual(content!.y);
    }
  }
  const about = page.getByRole("button", { name: "关于" });
  await about.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator(".brand-mark")).toHaveAttribute("src", "/app-icon.svg");
  await expect(dialog.getByText("非官方社区制谱工具", { exact: false })).toBeVisible();
  await expect(dialog.getByText("Lucide Icons")).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(about).toBeFocused();
});

test("captures the professional shell and game canvas states", async ({ page }) => {
  test.setTimeout(90_000);
  await forceStableCanvas(page);
  await page.goto("/");
  await waitForWelcome(page);
  await expect(page.locator(".welcome-edition")).toContainText("浏览器版");
  await expect(page.getByRole("button", { name: "打开工程 JSON" })).toHaveCount(0);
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

  const mainToolbar = page.locator(".topbar-main");
  const secondaryToolbar = page.locator(".topbar-secondary");
  await expect(mainToolbar.locator(".brand-mark")).toHaveAttribute("src", "/app-icon.svg");
  await expect(mainToolbar.getByRole("button", { name: "导入音频", exact: true })).toBeVisible();
  await expect(mainToolbar.getByRole("button", { name: "导入曲绘", exact: true })).toBeVisible();
  await expect(secondaryToolbar.getByRole("button", { name: "GROUND 网格" })).toBeVisible();
  await expect(secondaryToolbar.getByRole("button", { name: "SKY 网格" })).toBeVisible();
  await expect(secondaryToolbar.getByRole("button", { name: "进入沉浸模式" })).toBeVisible();
  await expect(page.getByRole("button", { name: "视图", exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: "关于" }).click();
  await expect(page.getByRole("dialog")).toContainText("非官方社区制谱工具");
  await expect(page).toHaveScreenshot("about-1440x900.png", SNAPSHOT_OPTIONS);
  await page.getByRole("button", { name: "关闭" }).click();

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
  await viewport.click({ position: skyPoint(layout, 0.5, 0.08) });
  await expect(viewport).toHaveAttribute("data-visible-skyarea-segments", "1");
  await waitForSceneReady(viewport);
  await expect(page).toHaveScreenshot("selected-skyarea-1440x900.png", SNAPSHOT_OPTIONS);

  await page.locator('input[type="file"][accept=".json,.ifproj.json"]').setInputFiles({
    name: "damaged.ifproj.json",
    mimeType: "application/json",
    buffer: Buffer.from("{damaged json", "utf8"),
  });
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await expect(page.getByRole("alertdialog")).toContainText("请选择完整的便携工程");
  await expect(page).toHaveScreenshot("error-state-1440x900.png", SNAPSHOT_OPTIONS);
  await page.keyboard.press("Shift+Tab");
  await expect(page.getByText("错误详情")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator(".dialog-details pre")).toBeVisible();
  await expect(page.locator(".dialog-details pre")).toContainText("JSON");
});

test("keeps direct toolbar controls reachable at 1024 by keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await forceStableCanvas(page);
  await page.goto("/");
  await page.getByRole("button", { name: "新建工程" }).click();
  await page.getByRole("dialog").getByLabel("工程名").fill("Compact Shell Test");
  await page.getByRole("dialog").getByRole("button", { name: "创建工程" }).click();
  const compactViewport = page.getByTestId("perspective-editor");
  await expect(compactViewport.locator("canvas")).toBeVisible();
  await waitForSceneReady(compactViewport);

  const mainToolbar = page.locator(".topbar-main");
  const secondaryToolbar = page.locator(".topbar-secondary");
  await expect(mainToolbar.getByRole("button", { name: "导入音频", exact: true })).toBeVisible();
  await expect(mainToolbar.getByRole("button", { name: "导入曲绘", exact: true })).toBeVisible();
  const groundGridToggle = secondaryToolbar.getByRole("button", { name: "GROUND 网格" });
  await groundGridToggle.focus();
  await expect(groundGridToggle).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(groundGridToggle).toHaveAttribute("aria-pressed", "false");
  const immersiveButton = secondaryToolbar.getByRole("button", { name: "进入沉浸模式" });
  await immersiveButton.focus();
  await expect(immersiveButton).toBeFocused();
  await expect(secondaryToolbar.getByRole("button", { name: "SKY 网格" })).toBeVisible();
  await expect(page.getByRole("button", { name: "视图", exact: true })).toHaveCount(0);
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
