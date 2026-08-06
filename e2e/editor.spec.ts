import { expect, test } from "@playwright/test";

test("places every first-phase note family and exposes the inspector", async ({ page }) => {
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

  const viewport = page.getByTestId("chart-viewport");
  await expect(viewport).toBeVisible();
  await expect(viewport.locator("canvas")).toBeVisible();
  const box = await viewport.boundingBox();
  expect(box).not.toBeNull();
  const width = box?.width ?? 800;
  const height = box?.height ?? 500;

  const placements = [
    ["Tap", "ground", 0.2],
    ["Hold", "ground", 0.36],
    ["左 Flick", "sky", 0.5],
    ["右 Flick", "sky", 0.66],
    ["Field", "sky", 0.82],
  ] as const;
  for (const [index, [tool, area, yRatio]] of placements.entries()) {
    await page.getByText(tool, { exact: true }).click();
    await viewport.click({
      position: {
        x: width * (area === "sky" ? 0.2 : 0.75),
        y: height * yRatio,
      },
    });
    await expect(page.getByText(`${index + 1} notes`, { exact: true })).toBeVisible();
  }

  await expect(page.getByText("FIELD", { exact: true })).toBeVisible();
  await page.getByTitle("从当前末端连续追加").click();
  await expect(page.getByText("分段链 · 共 2 段", { exact: true })).toBeVisible();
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
  await expect(page.getByText("5 notes", { exact: true })).toBeVisible();

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: /^保存/ }).click();
  const download = await downloadPromise;
  const projectPath = await download.path();
  expect(projectPath).not.toBeNull();
  await page.locator('input[type="file"][accept=".json,.ifproj.json"]').setInputFiles(projectPath!);
  await expect(page.getByRole("button", { name: "ULTIMATE" })).toHaveClass(/active/);
  await expect(page.getByText("5 notes", { exact: true })).toBeVisible();
  await expect(page.locator(".inspector-panel .field-row").filter({ hasText: "定数" }).locator("input"))
    .toHaveValue("10+");
  await page.screenshot({ path: "test-results/editor-smoke.png", fullPage: true });
});
