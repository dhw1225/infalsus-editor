import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import {
  createPerspectiveLayout,
  depthAtY,
  groundLaneCoordinatePoint,
} from "../src/core/perspective";

test("creates and edits a chart entirely in the perspective editor", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "开始创作" })).toBeVisible();
  await page.getByRole("button", { name: "新建工程" }).click();
  let dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox").selectOption("ultimate");
  await dialog.getByRole("textbox").fill("10+");
  await dialog.getByRole("button", { name: "创建工程" }).click();
  await expect(page.getByRole("button", { name: "ULTIMATE" })).toHaveClass(/active/);
  await expect(page.locator(".inspector-panel .field-row").filter({ hasText: "定数" }).locator("input"))
    .toHaveValue("10+");
  await page.locator(".inspector-panel .field-row").filter({ hasText: "基础 BPM" }).locator("input")
    .fill("120");

  const viewport = page.getByTestId("perspective-editor");
  await expect(viewport).toBeVisible();
  await expect(viewport.locator("canvas")).toBeVisible();
  await expect(page.getByTestId("chart-viewport")).toHaveCount(0);
  await page.getByLabel("吸附").uncheck();
  const box = await viewport.boundingBox();
  expect(box).not.toBeNull();
  const width = box?.width ?? 800;
  const height = box?.height ?? 500;

  const layout = createPerspectiveLayout(width, height);
  const groundJudgeY = layout.groundJudgeY;
  const skyJudgeY = layout.skyJudgeY;
  const placements = [
    ["Tap", width * 0.3, groundJudgeY * 0.7],
    ["Hold", width * 0.7, groundJudgeY * 0.58],
    ["左 Flick", width * 0.32, skyJudgeY * 0.72],
    ["右 Flick", width * 0.68, skyJudgeY * 0.57],
    ["Field", width * 0.5, skyJudgeY * 0.38],
  ] as const;
  for (const [index, [tool, x, y]] of placements.entries()) {
    await page.getByText(tool, { exact: true }).click();
    await viewport.click({ position: { x, y } });
    await expect(page.getByText(`${index + 1} notes`, { exact: true })).toBeVisible();
    if (tool === "Hold") {
      const beats = page.locator(".inspector-panel .field-row").filter({ hasText: "持续拍数" }).locator("input");
      const milliseconds = page.locator(".inspector-panel .field-row").filter({ hasText: "持续时间 (ms)" }).locator("input");
      await expect(beats).toHaveValue("1");
      await expect(milliseconds).toHaveValue("500");
      await beats.fill("2");
      await beats.press("Tab");
      await expect(milliseconds).toHaveValue("1000");
    }
    if (tool === "Field") {
      await expect(page.locator(".inspector-panel .field-row").filter({ hasText: "持续拍数" }).locator("input"))
        .toHaveValue("1");
      await expect(page.locator(".inspector-panel .field-row").filter({ hasText: "持续时间 (ms)" }).locator("input"))
        .toHaveValue("500");
    }
  }

  await expect(page.getByText("FIELD", { exact: true })).toBeVisible();
  await page.getByTitle("从当前末端连续追加").click();
  await expect(page.getByText("分段链 · 共 2 段", { exact: true })).toBeVisible();
  const durationBeats = page.locator(".inspector-panel .field-row").filter({ hasText: "持续拍数" }).locator("input");
  const durationMilliseconds = page.locator(".inspector-panel .field-row").filter({ hasText: "持续时间 (ms)" }).locator("input");
  await expect(durationBeats).toHaveValue("1");
  await expect(durationMilliseconds).toHaveValue("500");
  await page.locator(".inspector-panel .field-row").filter({ hasText: "起点中心" }).locator("input").fill("0.75");
  await page.locator(".inspector-panel .field-row").filter({ hasText: "起点宽度" }).locator("input").fill("0.1");
  await page.getByRole("button", { name: "1", exact: true }).click();
  await expect(page.locator(".inspector-panel .field-row").filter({ hasText: "终点中心" }).locator("input"))
    .toHaveValue("0.5");
  await expect(page.locator(".inspector-panel .field-row").filter({ hasText: "终点宽度" }).locator("input"))
    .toHaveValue("0.25");
  const fieldStartMs = Number(await page.locator(".inspector-panel .field-row")
    .filter({ hasText: "整链开始 (ms)" }).locator("input").inputValue());
  await durationBeats.fill("11/4");
  await durationBeats.press("Tab");
  await expect(durationBeats).toHaveValue("11/4");
  await expect(durationMilliseconds).toHaveValue("1375");
  await page.getByRole("button", { name: "2", exact: true }).click();
  await expect(page.locator(".inspector-panel .field-row").filter({ hasText: "分段开始 (ms)" }).locator("input"))
    .toBeDisabled();
  await expect(page.locator(".inspector-panel .field-row").filter({ hasText: "分段开始 (ms)" }).locator("input"))
    .toHaveValue(String(fieldStartMs + 1_375));
  await expect(durationBeats).toHaveValue("1");
  await expect(durationMilliseconds).toHaveValue("500");
  await page.screenshot({ path: "test-results/field-duration-smoke.png", fullPage: true });

  const fieldDepth = depthAtY(layout, "sky", placements[4][2]) ?? 0;
  const fieldStartSeconds = fieldDepth * 3.333333334 / 2;
  const timeInput = page.locator(".time-field input");
  await timeInput.fill((fieldStartSeconds + 1.5).toFixed(3));
  await expect(viewport).toHaveAttribute("data-visible-field-segments", "1");

  await timeInput.fill("0");
  await page.getByText("Tap", { exact: true }).click();
  await viewport.click({ position: { x: placements[0][1], y: placements[0][2] } });
  await expect(page.getByText("5 notes", { exact: true })).toBeVisible();
  await expect(page.getByText("TAP", { exact: true })).toBeVisible();

  const leftSide = groundLaneCoordinatePoint(layout, 0.5, 0.42);
  const rightSide = groundLaneCoordinatePoint(layout, 5.5, 0.42);
  await viewport.click({ position: leftSide });
  await expect(page.getByText("6 notes", { exact: true })).toBeVisible();
  await expect(page.locator(".inspector-panel .field-row").filter({ hasText: "起始轨道" }).locator("input"))
    .toHaveValue("0");
  await viewport.click({ position: rightSide });
  await expect(page.getByText("7 notes", { exact: true })).toBeVisible();
  await expect(page.locator(".inspector-panel .field-row").filter({ hasText: "起始轨道" }).locator("input"))
    .toHaveValue("5");

  const initialVisibleEnd = Number(await viewport.getAttribute("data-visible-end-us"));
  const speed = page.locator(".secondary-controls label").filter({ hasText: "谱面流速" }).locator('input[type="range"]');
  await speed.fill("4");
  await expect(speed).toHaveValue("4");
  await expect.poll(async () => Number(await viewport.getAttribute("data-visible-end-us")))
    .toBeLessThan(initialVisibleEnd);

  await page.getByText("流速", { exact: true }).click();
  await viewport.click({ position: { x: width * 0.18, y: groundJudgeY * 0.5 } });
  await expect(page.getByText("1 events", { exact: true })).toBeVisible();
  const multiplier = page.locator(".inspector-panel .field-row").filter({ hasText: "流速倍率" }).locator("input");
  await multiplier.fill("0");
  await multiplier.press("Tab");
  await expect(page.getByRole("alertdialog", { name: "无法设置流速倍率" })).toBeVisible();
  await page.getByRole("button", { name: "知道了" }).click();
  await expect(multiplier).toHaveValue("1");
  await page.getByRole("button", { name: "＋ 添加难度" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox").selectOption("minimal");
  await dialog.getByRole("button", { name: "添加难度", exact: true }).click();
  await expect(page.getByText("0 notes", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "MINIMAL" })).toHaveClass(/active/);

  page.once("dialog", (confirmation) => confirmation.accept());
  await page.getByRole("button", { name: "移除当前" }).click();
  await expect(page.getByRole("button", { name: "MINIMAL" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "ULTIMATE" })).toHaveClass(/active/);
  await expect(page.getByText("7 notes", { exact: true })).toBeVisible();
  await expect(page.getByText("1 events", { exact: true })).toBeVisible();

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: /^保存/ }).click();
  const download = await downloadPromise;
  const projectPath = await download.path();
  expect(projectPath).not.toBeNull();
  const portable = JSON.parse(await readFile(projectPath!, "utf8"));
  expect(portable).not.toHaveProperty("trackSpeed");
  expect(portable.manifest).not.toHaveProperty("trackSpeed");
  expect(portable.charts.ultimate).not.toHaveProperty("trackSpeed");
  await page.locator('input[type="file"][accept=".json,.ifproj.json"]').setInputFiles(projectPath!);
  await expect(page.getByRole("button", { name: "ULTIMATE" })).toHaveClass(/active/);
  await expect(page.getByText("7 notes", { exact: true })).toBeVisible();
  await expect(page.locator(".inspector-panel .field-row").filter({ hasText: "定数" }).locator("input"))
    .toHaveValue("10+");
  await page.screenshot({ path: "test-results/editor-smoke.png", fullPage: true });
});
