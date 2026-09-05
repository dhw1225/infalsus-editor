import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

const syntheticNativeChart = [
  "chart(170,0.5)",
  "tap(100,2,3)",
  "hold(200,2,1,400)",
  "flick(300,1,4,1,16)",
  "skyarea(400,16,32,8,20,32,8,1,2,600,0)",
  "bpm(1000,200,3)",
  "track(1200,1.25)",
].join("\n");

const flickDirectionRoundTripChart = [
  "chart(170,4)",
  "flick(124507,23,32,14,4)",
  "flick(124616,51,64,18,4)",
  "flick(124725,51,64,18,4)",
  "flick(124835,51,64,18,4)",
].join("\n");

const richSkyAreaChart = [
  "chart(120,4)",
  "hold(400,2,2,1800)",
  "tap(700,2,1)",
  "tap(1400,3,1)",
  "tap(2100,2,2)",
  // Three segments in one group; adjacent endpoints intentionally do not all match.
  "skyarea(400,12,32,8,20,32,8,0,1,700,0)",
  "skyarea(1100,8,32,6,26,32,6,1,2,700,0)",
  "skyarea(1800,24,32,8,10,32,10,2,1,600,0)",
  // A straight overlay and a second curved overlay cross both ground notes and group 0.
  "skyarea(700,16,32,12,16,32,12,0,0,1500,1)",
  "skyarea(900,8,32,6,24,32,6,2,1,1300,2)",
].join("\n");

test("imports synthetic native text into a new difficulty project", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "导入原生谱面" }).click();
  await page.locator('input[type="file"][accept=".spc,.txt,text/plain"]').setInputFiles({
    name: "Synthetic Song.spc",
    mimeType: "text/plain",
    buffer: Buffer.from(syntheticNativeChart, "utf8"),
  });

  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("工程名")).toHaveValue("Synthetic Song");
  await dialog.getByRole("combobox").selectOption("ultimate");
  await dialog.getByLabel("定数").fill("10+");
  await dialog.getByRole("button", { name: "导入并创建工程" }).click();

  await expect(page.getByRole("tab", { name: "ULTIMATE" })).toHaveClass(/active/);
  await expect(page.locator(".project-title")).toContainText("Synthetic Song");
  await expect(page.getByText("4 notes", { exact: true })).toBeVisible();
  await expect(page.getByText("2 events", { exact: true })).toBeVisible();
  await expect(page.locator(".inspector-panel input[type=number]").first()).toHaveValue("170");
  await expect(page.locator(".inspector-panel .field-row").filter({ hasText: "每小节拍数" }).locator("input"))
    .toHaveValue("1/2");
  await expect(page.locator(".inspector-panel .field-row").filter({ hasText: "定数" }).locator("input"))
    .toHaveValue("10+");

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: /保存/ }).click();
  const download = await downloadPromise;
  const projectPath = await download.path();
  expect(projectPath).not.toBeNull();
  const portable = JSON.parse(await readFile(projectPath!, "utf8"));
  expect(portable.format).toBe("infalsus-portable-v2");
  expect(portable.manifest.charts[0].chartFile).toBe("ultimate.spc");
  expect(portable.charts.ultimate).toContain("tap(100,2,3)");
  await page.locator('input[type="file"][accept=".json,.ifproj.json"]').setInputFiles(projectPath!);
  await expect(page.getByText("4 notes", { exact: true })).toBeVisible();
  await expect(page.locator(".inspector-panel .field-row").filter({ hasText: "每小节拍数" }).locator("input"))
    .toHaveValue("1/2");
});

test("round-trips edited native Flick directions through portable save and reopen", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "导入原生谱面" }).click();
  await page.locator('input[type="file"][accept=".spc,.txt,text/plain"]').setInputFiles({
    name: "Flick Direction Round Trip.spc",
    mimeType: "text/plain",
    buffer: Buffer.from(flickDirectionRoundTripChart, "utf8"),
  });

  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox").selectOption("forbidden");
  await dialog.getByRole("button", { name: "导入并创建工程" }).click();
  const nextObject = page.getByRole("button", { name: "下一个对象" });
  const direction = () => page.locator(".inspector-panel .field-row").filter({ hasText: "方向" }).locator("select");

  await nextObject.click();
  await expect(direction()).toHaveValue("right");
  await nextObject.click();
  await direction().selectOption("left");
  await nextObject.click();
  await expect(direction()).toHaveValue("right");
  await nextObject.click();
  await direction().selectOption("left");

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: /^保存/ }).click();
  const download = await downloadPromise;
  const projectPath = await download.path();
  expect(projectPath).not.toBeNull();
  const portable = JSON.parse(await readFile(projectPath!, "utf8"));
  expect(portable.charts.forbidden).toContain("flick(124507,23,32,14,4)");
  expect(portable.charts.forbidden).toContain("flick(124616,51,64,18,16)");
  expect(portable.charts.forbidden).toContain("flick(124725,51,64,18,4)");
  expect(portable.charts.forbidden).toContain("flick(124835,51,64,18,16)");

  await page.locator('input[type="file"][accept=".json,.ifproj.json"]').setInputFiles(projectPath!);
  await nextObject.click();
  await expect(direction()).toHaveValue("right");
  await nextObject.click();
  await expect(direction()).toHaveValue("left");
  await nextObject.click();
  await expect(direction()).toHaveValue("right");
  await nextObject.click();
  await expect(direction()).toHaveValue("left");
});

test("shows an explicit unsupported-file message for hashed sam input", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "导入原生谱面" }).click();
  await page.locator('input[type="file"][accept=".spc,.txt,text/plain"]').setInputFiles({
    name: "hashed-chart.sam",
    mimeType: "application/octet-stream",
    buffer: Buffer.from([0x53, 0x41, 0x4d, 0x00]),
  });

  const alert = page.getByRole("alertdialog");
  await expect(alert).toBeVisible();
  await expect(alert).toContainText("sam");
});

test("renders rich SkyArea shapes over readable ground notes in the timeline", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByRole("button", { name: "导入原生谱面" }).click();
  await page.locator('input[type="file"][accept=".spc,.txt,text/plain"]').setInputFiles({
    name: "Rich SkyArea Preview.spc",
    mimeType: "text/plain",
    buffer: Buffer.from(richSkyAreaChart, "utf8"),
  });

  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox").selectOption("forbidden");
  await dialog.getByRole("button", { name: "导入并创建工程" }).click();

  const timeline = page.getByTestId("timeline-scrubber");
  await expect(page.getByText("7 notes", { exact: true })).toBeVisible();
  await expect(timeline).toHaveAttribute("data-skyarea-objects", "3");
  await expect(timeline).toHaveAttribute("data-skyarea-segments", "5");
  await expect(timeline).toHaveAttribute("data-ground-preview-rows", "6");
  await timeline.screenshot({ path: "test-results/timeline-skyarea-rich-detail.png" });
  await page.screenshot({
    path: "test-results/timeline-skyarea-rich-1440x900.png",
    fullPage: true,
  });

  await page.getByRole("button", { name: "下一个对象" }).click();
  await page.getByRole("button", { name: "下一个对象" }).click();
  await expect(page.getByText("SKYAREA", { exact: true })).toBeVisible();
  await expect(page.locator(".statusbar span").nth(1)).toContainText("SkyArea");
  await expect(page.getByTestId("perspective-editor")).toHaveAttribute("data-visible-skyarea-segments", "5");
  await page.waitForTimeout(300);
  await page.screenshot({
    path: "test-results/timeline-skyarea-rich-selected-1440x900.png",
    fullPage: true,
  });
});
