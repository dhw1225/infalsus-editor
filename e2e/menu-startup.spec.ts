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

test("traps project-dialog focus, validates Enter and restores the invoking control", async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 640 });
  await page.goto("/");
  const create = page.getByRole("button", { name: "新建工程" });
  await create.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("工程名")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("alert")).toContainText("请输入工程名");
  await dialog.getByRole("button", { name: "关闭" }).focus();
  await page.keyboard.press("Shift+Tab");
  await expect(dialog.getByRole("button", { name: "创建工程" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "关闭" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(create).toBeFocused();
  await page.getByRole("button", { name: "关于" }).click();
  await expect(dialog).toContainText("浏览器版");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "关于" })).toBeFocused();
});
