import { test, expect, type Page } from "@playwright/test";
import { advance, button, controlledClock, imports, launch, mouseAt, openSetup, seedPreferences, stopInputPanel, testInputPanel } from "./helpers/playtest";

test.use({ launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } });
const options = { animations: "disabled", maxDiffPixels: 650, timeout: 15000 } as const;

async function shot(page: Page, name: string) {
  await page.mouse.move(1, 1);
  await expect(page).toHaveScreenshot(name + ".png", options);
}

test("captures setup, settings, practice, paused view, records and analysis", async ({ page }) => {
  test.setTimeout(80_000);
  await controlledClock(page);
  await seedPreferences(page);
  await imports(page, undefined, undefined, "/?visual-test=1&renderer=canvas");
  await openSetup(page);
  await shot(page, "setup");
  await button(page, "试玩设置").click();
  await shot(page, "settings");
  await button(page, "偏移与校准").click();
  await shot(page, "calibration");
  await button(page, "画面与判定").click();
  await shot(page, "feedback-settings");
  await button(page, "音量与节拍器").click();
  await shot(page, "sound-settings");
  await testInputPanel(page);
  await expect(page).toHaveScreenshot("input-chord.png", options);
  await stopInputPanel(page);
  await shot(page, "input-report");
  await button(page, "取消").click();
  await button(page, "自定义").click();
  await page.getByLabel("循环练习").check();
  await launch(page);
  await advance(page, 250);
  await shot(page, "practice");
  await button(page, "本轮后停止").click();
  await advance(page, 2315);
  await page.keyboard.press("a");
  await advance(page, 190);
  await page.keyboard.down("s");
  await advance(page, 405);
  await page.keyboard.press("f");
  await advance(page, 200);
  await page.keyboard.press("Escape");
  await expect(page.locator(".pt-shell")).toHaveAttribute("data-phase", "paused");
  await shot(page, "paused");
  await page.keyboard.up("s");
  await button(page, "继续试玩").click();
  await expect(page.locator(".pt-shell")).toHaveAttribute("data-phase", "resuming");
  await advance(page, 4600);
  await expect(page.locator(".pt-result")).toHaveCount(0);
  await expect(page.locator(".pt-rest")).toBeVisible();
  await shot(page, "practice-rest");
  await button(page, "练习记录").click();
  await page.getByLabel("音符筛选").selectOption("sky");
  await shot(page, "result-trace");
  await button(page, "时间分析").click();
  await shot(page, "analysis");
  await button(page, "从头重试").click();
  await advance(page, 2575);
  await page.keyboard.press("a");
  await advance(page, 250);
  await page.keyboard.down("s");
  await advance(page, 580);
  await mouseAt(page, 0.64);
  await advance(page, 940);
  await page.keyboard.up("s");
  await advance(page, 1100);
  await expect(page.locator(".pt-overview")).toBeVisible();
  await shot(page, "overview");
  await button(page, "重新准备").click();
  await button(page, "从头").click();
  await page.getByRole("button", { name: /^自动演示/ }).click();
  await launch(page);
  await advance(page, 5700);
  await expect(page.locator(".pt-overview")).toBeVisible();
  await expect(page.locator(".pt-rank")).toHaveText("EX+");
  await expect(page.locator(".pt-art")).toContainText("辅助 31 项");
  await shot(page, "overview-auto");
});

for (const renderer of ["canvas", "webgl"]) {
  test("retains the approaching notes behind rapid missed chords in " + renderer, async ({ page }) => {
    await controlledClock(page);
    await seedPreferences(page);
    const notes = ["chart(200,4)", ...Array.from({ length: 54 }, (_, i) =>
      "tap(" + (600 + 33 * Math.floor(i / 6)) + ",1," + (i % 6) + ")"),
      "tap(940,2,2)", "tap(1020,1,0)", "tap(1020,1,5)", "hold(1100,3,1,550)"];
    await imports(page, notes.join("\n"), "Density Study", "/?visual-test=1&renderer=" + renderer);
    await openSetup(page);
    await launch(page);
    await advance(page, 2850);
    await expect(page.locator(".pt-hud")).toHaveAttribute("data-breaks", "24");
    await expect(page.locator(".pt-verdict:visible")).toHaveCount(6);
    await expect(page).toHaveScreenshot(renderer + "-dense-break.png", options);
  });

  test("keeps six separate chord judgements legible on top of a dense approach in " + renderer, async ({ page }) => {
    await controlledClock(page);
    await seedPreferences(page);
    const notes = ["chart(192,4)", ...Array.from({ length: 6 }, (_, i) => "tap(900,1," + i + ")"),
      "flick(1020,19,32,12,4)", "skyarea(1100,21,32,10,14,32,9,1,2,600,0)",
      "tap(1070,2,2)", "tap(1140,1,5)", "tap(1150,1,1)", "tap(1220,1,4)",
      "hold(1330,2,1,650)", "tap(1440,1,0)", "tap(1600,2,3)", "tap(1800,1,5)"];
    await imports(page, notes.join("\n"), "Chord Study", "/?visual-test=1&renderer=" + renderer);
    await openSetup(page);
    await launch(page);
    await advance(page, 2850);
    await page.keyboard.down("ShiftLeft");
    await advance(page, 43);
    await page.keyboard.down("a");
    await advance(page, 32);
    for (const key of ["s", "d", "f"]) await page.keyboard.down(key);
    await advance(page, 34);
    await page.keyboard.down("Space");
    await advance(page, 32);
    await expect(page.locator(".pt-verdict:visible")).toHaveCount(6);
    await expect(page.locator(".pt-key-hints kbd[data-active=true]")).toHaveCount(6);
    await expect(page.locator(".pt-verdict small").filter({ hasText: "LATE" })).toHaveCount(1);
    await expect(page.locator(".pt-verdict small").filter({ hasText: "EARLY" })).toHaveCount(2);
    await expect(page).toHaveScreenshot(renderer + "-chord.png", options);
  });

  test("renders active Hold, Flick, sides, SkyArea and lockout in " + renderer, async ({ page }) => {
    test.setTimeout(80_000);
    await controlledClock(page);
    await seedPreferences(page);
    await imports(page, undefined, undefined, "/?visual-test=1&renderer=" + renderer);
    await openSetup(page);
    await expect(page.locator(".pt-shell")).toHaveAttribute("data-backend", renderer);
    await launch(page);
    await advance(page, 1000);
    await expect(page).toHaveScreenshot(renderer + "-countdown.png", options);
    await advance(page, 1575);
    await page.keyboard.press("a");
    await advance(page, 250);
    await page.keyboard.down("s");
    await advance(page, 60);
    await expect(page.locator(".pt-field")).toHaveAttribute("data-holds", "1");
    await expect(page.locator(".pt-field")).toHaveAttribute("data-sky-status", "inside");
    await expect(page).toHaveScreenshot(renderer + "-hold.png", options);
    await advance(page, 240);
    await page.keyboard.press("f");
    await advance(page, 50);
    await expect(page.locator(".pt-verdict").filter({ hasText: "EXACT" }).first()).toBeVisible();
    await expect(page).toHaveScreenshot(renderer + "-strike.png", options);
    await advance(page, 100);
    await page.keyboard.down("ShiftLeft");
    await advance(page, 100);
    await mouseAt(page, 0.76);
    await advance(page, 55);
    await expect(page.locator(".pt-hud")).toHaveAttribute("data-breaks", "0");
    await expect(page).toHaveScreenshot(renderer + "-flick.png", options);
    await mouseAt(page, 0.02);
    await advance(page, 250);
    await expect(page.locator(".pt-field")).toHaveAttribute("data-sky-status", "broken");
    await expect(page).toHaveScreenshot(renderer + "-broken.png", options);
    await page.keyboard.up("s");
    await mouseAt(page, .64);
    await advance(page, 60);
    await expect(page.locator(".pt-field")).toHaveAttribute("data-sky-status", "broken");
    await expect(page.locator(".pt-field")).toHaveAttribute("data-holds", "0");
    await expect(page).toHaveScreenshot(renderer + "-disconnected.png", options);
    await page.keyboard.down("d");
    await advance(page, 400);
    await expect(page.locator(".pt-field")).toHaveAttribute("data-sky-status", "inside");
    await expect(page.locator(".pt-field")).toHaveAttribute("data-holds", "1");
    await expect(page).toHaveScreenshot(renderer + "-recovered.png", options);
  });
}
