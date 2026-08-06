import { expect, test } from "@playwright/test";

test("places every first-phase note family and exposes the inspector", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("CHART STUDIO", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "新建", exact: true }).click();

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
  await page.screenshot({ path: "test-results/editor-smoke.png", fullPage: true });
});
