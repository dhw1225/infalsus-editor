import { expect, test, type Locator, type Page } from "@playwright/test";
import { createPerspectiveLayout, groundLaneCoordinatePoint, skyPoint } from "../src/core";
import { waitForSceneReady } from "./helpers/scene-ready";

const layoutKey = "infalsus-editor.layout.v1";
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function openProject(page: Page, name = "Studio layout") {
  await page.goto("/?visual-test=1&renderer=webgl&visual-seed=0.417239");
  await button(page, "新建工程").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("工程名").fill(name);
  await dialog.getByRole("combobox").selectOption("forbidden");
  await button(page, "创建工程").click();
  const viewport = page.getByTestId("perspective-editor");
  await waitForSceneReady(viewport);
  return viewport;
}

async function drag(page: Page, handle: Locator, dx: number, dy: number, cancel = false) {
  const bounds = await handle.boundingBox();
  expect(bounds).not.toBeNull();
  const x = bounds!.x + bounds!.width / 2;
  const y = bounds!.y + bounds!.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 5 });
  if (cancel) await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(page.locator(".app-shell")).not.toHaveAttribute("data-resizing");
}

test("resizes live panels, reprojects hits, and restores preferences without touching the project", async ({ page }) => {
  const viewport = await openProject(page);
  const inspector = page.getByRole("separator", { name: "检查器宽度" });
  const timeline = page.getByRole("separator", { name: "时间轴高度" });
  const timelineDock = page.locator(".timeline-dock");
  const properties = page.locator(".workspace-inspector-panel");
  const saved = page.waitForEvent("download");
  await button(page, "保存工程").click();
  await saved;
  await expect(page.getByText("已保存", { exact: true })).toBeVisible();
  const before = await waitForSceneReady(viewport);

  await drag(page, inspector, -64, 0);
  await expect(properties).toHaveCSS("width", "364px");
  const wider = await waitForSceneReady(viewport, before.version);
  expect(wider.width).toBe(before.width - 64);
  await drag(page, timeline, 0, -96);
  await expect(timelineDock).toHaveCSS("height", "248px");
  const taller = await waitForSceneReady(viewport, wider.version);
  expect(taller.height).toBe(wider.height - 96);

  await drag(page, inspector, -36, 0, true);
  await expect(properties).toHaveCSS("width", "364px");
  await drag(page, timeline, 0, 60, true);
  await expect(timelineDock).toHaveCSS("height", "248px");
  await inspector.press("ArrowLeft");
  await expect(properties).toHaveCSS("width", "372px");
  await timeline.press("Shift+ArrowDown");
  await expect(timelineDock).toHaveCSS("height", "216px");
  await timeline.dblclick();
  await expect(timelineDock).toHaveCSS("height", "152px");
  await timeline.press("ArrowUp");
  await expect(timelineDock).toHaveCSS("height", "160px");
  await button(page, "折叠时间轴").click();
  await button(page, "检查器").click();
  await expect(properties).toBeHidden();
  await expect(page.locator(".timeline-surface")).toBeHidden();
  await expect.poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "{}"), layoutKey)).toEqual({
    inspectorWidth: 372, timelineHeight: 160, timelineCollapsed: true, inspectorCollapsed: true,
  });
  await expect(button(page, "撤销")).toBeDisabled();
  await expect(page.getByText("已保存", { exact: true })).toBeVisible();

  await openProject(page, "Restored layout");
  await expect(properties).toBeHidden();
  await expect(page.locator(".timeline-surface")).toBeHidden();
  await button(page, "检查器").click();
  await button(page, "展开时间轴").click();
  await expect(properties).toHaveCSS("width", "372px");
  await expect(timelineDock).toHaveCSS("height", "160px");
  const current = await waitForSceneReady(viewport);
  await page.getByText("Tap", { exact: true }).click();
  const layout = createPerspectiveLayout(current.width, current.height);
  await viewport.click({ position: groundLaneCoordinatePoint(layout, 3.5, 0.34) });
  await expect(page.getByLabel("起始轨道", { exact: true })).toHaveValue("3");
  await expect(page.getByLabel("曲名", { exact: true })).toHaveCount(0);

  await button(page, "编辑器设置").click();
  await button(page, "恢复默认布局").click();
  await page.keyboard.press("Escape");
  await expect(button(page, "编辑器设置")).toBeFocused();
  await expect(properties).toHaveCSS("width", "300px");
  await expect(timelineDock).toHaveCSS("height", "152px");
  await waitForSceneReady(viewport, current.version);
  await expect(page.getByLabel("起始轨道", { exact: true })).toHaveValue("3");
  await button(page, "撤销").click();
  await expect(viewport).toHaveAttribute("data-visible-note-heads", "0");
  await expect(page.getByLabel("曲名", { exact: true })).toHaveCount(1);
});

test("preserves microseconds and micro-BPM when transport and timing inputs only receive focus", async ({ page }) => {
  await openProject(page);
  const base = page.getByLabel("基础 BPM", { exact: true });
  const clock = page.getByRole("spinbutton", { name: "当前时间" });
  const timeline = page.getByTestId("timeline-scrubber");
  await base.fill("173.123456");
  await base.press("Enter");
  await clock.fill("1.234567");
  await clock.press("Enter");
  await expect(clock).toHaveValue("1.235");
  await clock.focus();
  await clock.press("Tab");

  await button(page, "定时工具").click();
  const bpm = page.getByLabel("当前 BPM", { exact: true });
  await expect(bpm).toHaveValue("173.123456");
  await bpm.focus();
  await bpm.press("Tab");
  await button(page, "设为第 1 拍").click();
  await button(page, "属性").click();
  expect({
    bpm: await base.inputValue(),
    offsetUs: await timeline.getAttribute("data-beat-zero-us"),
  }).toEqual({ bpm: "173.123456", offsetUs: "1234567" });

  await button(page, "撤销").click();
  await expect(timeline).toHaveAttribute("data-beat-zero-us", "0");
  await expect(base).toHaveValue("173.123456");
  await button(page, "撤销").click();
  await expect(button(page, "撤销")).toBeDisabled();
});

test("fits newly authored content, preserves manual navigation and clears marker hints", async ({ page }) => {
  const viewport = await openProject(page);
  const timeline = page.getByTestId("timeline-scrubber");
  const surface = timeline.locator(".timeline-surface");
  const hint = timeline.locator(".timeline-tooltip");
  const start = async () => Number(await timeline.getAttribute("data-view-start-us"));
  const end = async () => Number(await timeline.getAttribute("data-view-end-us"));
  const emptyEnd = await end();
  expect(emptyEnd).toBeGreaterThan(10_000_000);
  await expect(page.locator(".empty-chart-hint")).toBeVisible();
  const size = await waitForSceneReady(viewport);
  await page.keyboard.press("1");
  await viewport.click({ position: groundLaneCoordinatePoint(createPerspectiveLayout(size.width, size.height), 2.5, 0.3) });
  const field = page.getByLabel("时间 (ms)", { exact: true });
  await expect(field).toBeVisible();
  await expect(page.locator(".empty-chart-hint")).toBeHidden();
  expect(await start()).toBe(0);
  const fittedEnd = await end();
  expect(fittedEnd).toBeLessThan(emptyEnd);
  const timeUs = Number(await field.inputValue()) * 1_000;
  const hoverMarker = async () => {
    const box = (await surface.boundingBox())!;
    const laneHeight = Number(await surface.getAttribute("data-lane-height"));
    const top = Number(await surface.getAttribute("data-ground-top"));
    await surface.hover({ position: { x: box.width * timeUs / fittedEnd, y: top + 2.5 * laneHeight } });
    await expect(hint).toContainText("Tap");
    await expect(hint).toBeInViewport({ ratio: 1 });
  };
  await hoverMarker();
  await page.mouse.move(2, 2);
  await expect(hint).toBeHidden();
  await drag(page, page.getByRole("separator", { name: "时间轴高度" }), 0, -78);
  await hoverMarker();
  await page.keyboard.down("Shift");
  await page.mouse.wheel(0, -5000);
  await page.keyboard.up("Shift");
  await expect(hint).toBeHidden();
  await expect(timeline).toHaveAttribute("data-view-start-us", "-5000000");
  await button(page, "放大时间轴").click();
  const manualSpan = await end() - await start();
  expect(manualSpan).toBeLessThan(fittedEnd);
  await field.fill("5000");
  await field.press("Enter");
  expect(await end() - await start()).toBe(manualSpan);
  await button(page, "适应完整时间轴").click();
  expect(await start()).toBe(0);
  expect(await end()).toBeGreaterThan(5_000_000);
  await button(page, "撤销").click();
  expect(await end()).toBe(fittedEnd);
});

const sizes = [
  [960, 640], [1024, 768], [1121, 640], [1280, 720], [1366, 768],
  [1440, 900], [1920, 1080], [2560, 1440],
] as const;

test("keeps four difficulties, transport, grids, timing and all tools reachable at every workspace size", async ({ page }) => {
  test.setTimeout(90_000);
  const viewport = await openProject(page, "Very long project name · 高密度布局下检查标题、难度及所有工作区入口");
  for (const value of ["minimal", "evolved", "ultimate"]) {
    await button(page, "＋ 添加难度").click();
    await page.getByRole("dialog").getByRole("combobox").selectOption(value);
    await button(page, "添加难度").click();
  }
  await button(page, "循环播放").click();
  await expect(page.getByRole("tab")).toHaveCount(4);
  for (const [width, height] of sizes) {
    await test.step(`${width}×${height}`, async () => {
      await page.setViewportSize({ width, height });
      await waitForSceneReady(viewport);
      for (const name of ["播放", "长按预览播放", "工程菜单", "保存工程", "编辑器设置", "导入音频", "导入曲绘",
        "GROUND 网格", "SKY 网格", "进入沉浸模式", "检查器", "定时工具", "清除循环范围"]) {
        await expect(button(page, name)).toBeInViewport({ ratio: 1 });
      }
      const overflows = await page.evaluate(() => {
        const groups = document.querySelectorAll<HTMLElement>(
          ".topbar-main, .topbar-secondary, .secondary-controls, .project-operations, .studio-controls, .timeline-controls, .statusbar",
        );
        return Array.from(groups).filter((el) => el.scrollWidth > el.clientWidth
          || el.scrollHeight > el.clientHeight).map((el) => el.className);
      });
      expect(overflows).toEqual([]);
      if (width === 960) await button(page, "工具").click();
      await expect(page.locator(".tool-button:visible")).toHaveCount(10);
      expect(await page.locator(".tool-palette").evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true);
      if (width === 960) await page.keyboard.press("Escape");
      await button(page, "定时工具").click();
      const timing = page.locator(".timeline-timing-tools");
      await expect(timing).toBeVisible();
      expect(await timing.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      if (height >= 720) expect(await timing.evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true);
      await button(page, "属性").click();
      await expect(page.locator(".inspector-panel")).toBeVisible();
      if (width <= 1120) await page.keyboard.press("Escape");
    });
  }
});

test("hits the intended GROUND lane and SKY fraction after each WebGL viewport change", async ({ page }) => {
  test.setTimeout(90_000);
  const viewport = await openProject(page);
  await expect(viewport).toHaveAttribute("data-renderer", "webgl");
  for (const [width, height] of sizes) {
    await test.step(`${width}×${height}`, async () => {
      await page.setViewportSize({ width, height });
      const scene = await waitForSceneReady(viewport);
      const layout = createPerspectiveLayout(scene.width, scene.height);
      const checkHit = async (tool: string, position: { x: number; y: number }, field: string, value: string) => {
        await page.keyboard.press(tool);
        await viewport.click({ position });
        if (width <= 1120) await button(page, "检查器").click();
        await expect(page.getByLabel(field, { exact: true })).toHaveValue(value);
        if (width <= 1120) await page.keyboard.press("Escape");
        await button(page, "撤销").click();
        await expect(viewport).toHaveAttribute("data-visible-note-heads", "0");
      };
      await checkHit("1", groundLaneCoordinatePoint(layout, 4.5, 0.28), "起始轨道", "4");
      await checkHit("5", skyPoint(layout, 0.375, 0.25), "起点中心", "3/8");
    });
  }
});

test("isolates shortcuts and restores focus across menus, settings and drawer drafts", async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 640 });
  const viewport = await openProject(page);
  await button(page, "工程菜单").click();
  const menu = page.getByRole("dialog", { name: "工程菜单" });
  await expect(menu.getByRole("button", { name: "新建", exact: true })).toBeFocused();
  await expect(menu.getByRole("button", { name: /导入原生谱面/ })).toBeVisible();
  await expect(menu.getByRole("button", { name: /导入便携工程/ })).toBeVisible();
  await page.keyboard.press("F10");
  await expect(page.locator(".app-shell")).toHaveAttribute("data-workspace-mode", "edit");
  await page.keyboard.press("Escape");
  await expect(button(page, "工程菜单")).toBeFocused();
  await button(page, "工具").click();
  await page.getByText("Tap", { exact: true }).click();
  await expect(button(page, "工具")).toBeFocused();
  const { width, height } = await waitForSceneReady(viewport);
  await viewport.click({ position: groundLaneCoordinatePoint(createPerspectiveLayout(width, height), 2.5, 0.32) });
  await button(page, "检查器").click();
  const lane = page.getByLabel("起始轨道", { exact: true });
  await expect(lane).toHaveValue("2");
  await lane.fill("4");
  await lane.press("Escape");
  await expect(lane).toHaveValue("2");
  await expect(lane).toBeVisible();
  await lane.press("Escape");
  await expect(button(page, "检查器")).toBeFocused();
  await button(page, "编辑器设置").click();
  await page.keyboard.press("Delete");
  await page.keyboard.press("F10");
  await expect(page.getByRole("dialog", { name: "编辑器设置" })).toBeVisible();
  await expect(page.locator(".app-shell")).toHaveAttribute("data-workspace-mode", "edit");
  await page.keyboard.press("Escape");
  await expect(button(page, "编辑器设置")).toBeFocused();
  await expect(viewport).toHaveAttribute("data-visible-note-heads", "1");
});

test("navigates a long SkyArea chain, distinguishes movement scope and previews both easing curves", async ({ page }) => {
  const viewport = await openProject(page);
  const { width, height } = await waitForSceneReady(viewport);
  await page.getByText("SkyArea", { exact: true }).click();
  await viewport.click({ position: skyPoint(createPerspectiveLayout(width, height), 0.5, 0.18) });
  for (let i = 1; i < 9; i++) await button(page, "追加").click();
  await expect(page.locator(".segment-count")).toHaveText("9 / 9 段");
  await expect(button(page, "编辑第 9 段")).toBeInViewport({ ratio: 1 });
  await button(page, "当前段").click();
  await expect(viewport).toHaveAttribute("data-skyarea-selection-scope", "segment");
  await button(page, "编辑第 9 段").press("Home");
  await expect(button(page, "编辑第 1 段")).toBeFocused();
  await button(page, "编辑第 1 段").press("ArrowRight");
  await expect(button(page, "编辑第 2 段")).toBeFocused();
  await expect(page.getByLabel("分段开始 (ms)")).toBeDisabled();
  await button(page, "整体").click();
  await expect(viewport).toHaveAttribute("data-skyarea-selection-scope", "whole");
  await expect(page.locator(".segment-count")).toHaveText("2 / 9 段");
  const curves = page.locator(".easing-field polyline");
  const linear = await curves.first().getAttribute("points");
  await page.getByLabel("左边界曲线").selectOption("ease-in");
  await page.getByLabel("右边界曲线").selectOption("ease-out");
  expect(await curves.first().getAttribute("points")).not.toBe(linear);
  expect(await curves.last().getAttribute("points")).not.toBe(await curves.first().getAttribute("points"));
  await button(page, "删除当前分段").click();
  await expect(page.locator(".segment-count")).toHaveText("1 / 8 段");
  await button(page, "撤销").click();
  await expect(page.getByTestId("timeline-scrubber")).toHaveAttribute("data-skyarea-segments", "9");
  await expect(page.getByLabel("曲名", { exact: true })).toBeVisible();
  await button(page, "下一个对象").click();
  await expect(page.locator(".segment-tabs button")).toHaveCount(9);
});

test("opens every validation result from the status bar and selects the implicated note", async ({ page }) => {
  await page.goto("/");
  await button(page, "导入原生谱面").click();
  const warnings = Array.from({ length: 22 }, (_, index) => `tap(${index * 240},1,0)`);
  await page.locator('input[accept=".spc,.txt,text/plain"]').setInputFiles({
    name: "Warnings.spc", mimeType: "text/plain", buffer: Buffer.from(["chart(125,4)", ...warnings].join("\n")),
  });
  await page.getByRole("dialog").getByRole("combobox").selectOption("minimal");
  await button(page, "导入并创建工程").click();
  await waitForSceneReady(page.getByTestId("perspective-editor"));
  await expect(page.locator(".validation-heading .issue-count")).toHaveText("22");
  await button(page, "检查器").click();
  await button(page, "查看谱面校验").click();
  await expect(page.locator(".validation-heading")).toBeFocused();
  await expect(page.locator(".validation-item")).toHaveCount(20);
  await button(page, "下一页校验结果").click();
  await expect(page.locator(".validation-item")).toHaveCount(2);
  await page.locator(".validation-item").last().click();
  await expect(page.locator(".note-chip.tap")).toBeInViewport();
  await expect(page.getByLabel("时间 (ms)", { exact: true })).toHaveValue("5040");
  await expect(page.locator(".inspector-panel")).not.toContainText("工程信息");
});
