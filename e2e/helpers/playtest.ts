import { expect, type Page } from "@playwright/test";
import { DEFAULT_PLAYTEST, PLAYTEST_STORAGE_KEY, type PlaytestPreferences } from "../../src/playtest/preferences";

export const playChart = [
  "chart(120,4)",
  "tap(550,1,1)",
  "hold(800,2,2,1500)",
  "tap(1100,1,4)",
  "tap(1250,1,0)",
  "flick(1350,16,32,14,4)",
  "skyarea(600,16,32,12,16,32,10,1,2,700,0)",
  "skyarea(1300,16,32,12,23,32,14,1,2,900,0)",
  "tap(1625,1,5)",
  "tap(1800,1,1)",
  "flick(1900,22,32,12,16)",
  "tap(2000,1,4)",
  "tap(2300,1,3)",
  "tap(2320,1,0)",
  "hold(2400,1,1,625)",
  "tap(2825,2,3)",
  "flick(3000,8,32,12,4)",
  "bpm(2200,180,3)",
  "track(1750,1.25)",
  "lane(500,5,0)",
  "lane(1500,5,1)",
].join("\n");

export function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

export async function imports(page: Page, text = playChart, title = "Orbit Study", url = "/") {
  await page.goto(url);
  await button(page, "导入原生谱面").click();
  await page.locator('input[accept=".spc,.txt,text/plain"]').setInputFiles({
    name: title + ".spc", mimeType: "text/plain", buffer: Buffer.from(text),
  });
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox").selectOption("forbidden");
  await dialog.getByLabel("定数").fill("10+");
  await dialog.getByRole("button", { name: "导入并创建工程" }).click();
  await expect(page.getByTestId("perspective-editor")).toHaveAttribute("data-scene-ready", "true");
}

export async function seedPreferences(page: Page, overrides: Partial<PlaytestPreferences> = {}) {
  await page.addInitScript(({ storage, prefs }) => {
    localStorage.setItem(storage, JSON.stringify(prefs));
  }, { storage: PLAYTEST_STORAGE_KEY, prefs: { ...DEFAULT_PLAYTEST, pointerMode: "absolute", ...overrides } });
}

declare global { interface Window { studioAudioMs: number } }

// Only deterministic workflow/screenshot tests use this clock. Hardware sampling
// and dispatch performance must never be measured under these replacements.
export async function controlledClock(page: Page, { scriptedLock = false } = {}) {
  await page.addInitScript((isolateMouse) => {
    window.studioAudioMs = 20_000;
    Object.defineProperty(performance, "now", { value: () => window.studioAudioMs });
    Object.defineProperty(Event.prototype, "timeStamp", { get: () => window.studioAudioMs });
    Object.defineProperties(AudioContext.prototype, {
      currentTime: { get: () => window.studioAudioMs / 1000 },
      getOutputTimestamp: { value: () => ({ contextTime: window.studioAudioMs / 1000, performanceTime: window.studioAudioMs }) },
    });
    // On Windows, an unadjusted lock can receive desktop motion even in
    // headless Chromium. Keep scripted trajectories isolated from that mouse.
    // The real pointer-lock and page.mouse integration tests do not opt in.
    if (isolateMouse) {
      const isolate = (event: Event) => {
        if (document.pointerLockElement && event.isTrusted) event.stopImmediatePropagation();
      };
      window.addEventListener("pointerrawupdate", isolate, true);
      window.addEventListener("pointermove", isolate, true);
    }
  }, scriptedLock);
}

export async function advance(page: Page, ms: number) {
  await page.evaluate(async (by) => {
    window.studioAudioMs += by;
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  }, ms);
}

export async function openSetup(page: Page) {
  await button(page, "试玩").click();
  await expect(page.locator(".pt-field")).toHaveAttribute("data-scene-ready", "true");
  await expect(page.getByTestId("perspective-editor")).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
}

// A deterministic interval display check. These packets say nothing about
// the polling rate of the machine running the test.
export async function testInputPanel(page: Page) {
  await button(page, "输入检查").click();
  await button(page, "开始检查").click();
  for (const code of ["ShiftLeft", "KeyA", "KeyS", "KeyD", "KeyF", "Space"]) await page.keyboard.down(code);
  await expect(page.locator(".pt-check-key[data-held=true]")).toHaveCount(6);
  await page.evaluate(() => {
    const origin = window.studioAudioMs;
    const { x, width } = document.querySelector(".pt-check-rail")!.getBoundingClientRect();
    for (const offset of [0, 0, 1, 6, 15, 28, 133]) {
      window.studioAudioMs = origin + offset;
      window.dispatchEvent(new PointerEvent("pointerrawupdate", {
        pointerType: "mouse", clientX: x + width * (offset < 20 ? .2 : .75),
      }));
    }
  });
  await advance(page, 867);
  await expect(page.locator(".pt-input-check")).toContainText("7 点");
}

export async function stopInputPanel(page: Page) {
  for (const code of ["ShiftLeft", "KeyA", "KeyS", "KeyD", "KeyF", "Space"]) await page.keyboard.up(code);
  await page.keyboard.press("Escape");
  const panel = page.locator(".pt-input-check");
  await expect(panel).toHaveAttribute("data-running", "false");
  await expect(panel).toContainText("最多同时 6 轨");
  await expect(panel.locator("dd")).toHaveText(["5.00", "13.00", "13.00", "13.00", "105.00", "40.00%"]);
  await expect(panel).toContainText("其中 1 次时间戳相同");
}

export async function launch(page: Page) {
  await page.locator(".pt-start").click();
  await expect(page.locator(".pt-shell")).toHaveAttribute("data-phase", /countdown|playing/);
  await expect(page.locator(".pt-field")).toHaveAttribute("data-scene-ready", "true");
}

export async function mouseAt(page: Page, x: number) {
  const screen = await page.locator(".pt-field").evaluate((el, ratio) => {
    const a = Number(el.getAttribute("data-sky-left"));
    const b = Number(el.getAttribute("data-sky-right"));
    return { x: a + (b - a) * ratio, y: window.innerHeight * 0.62 };
  }, x);
  await page.mouse.move(screen.x, screen.y);
  await advance(page, 0);
}
