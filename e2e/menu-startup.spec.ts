import { expect, test } from "@playwright/test";

test("startup hands focus to the editor before menu interaction", async ({ page }) => {
  await page.goto("/");
  await page.locator(".welcome-actions .primary").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("工程名").fill("Menu Test");
  await dialog.locator(".dialog-actions .primary").click();

  const playback = page.getByRole("textbox", { name: "播放倍率" });
  const subdivision = page.locator(".secondary-controls label").filter({ hasText: "分音" }).locator("select");
  await expect(page.locator(".app-shell")).toBeVisible();
  await expect(page.locator(".topbar")).toBeFocused();

  await playback.fill("1.25");
  await playback.press("Enter");
  await expect(playback).toHaveValue("1.25");

  await subdivision.click();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(subdivision).toHaveValue("6");
});
