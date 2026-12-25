import { expect, test, type Page } from "@playwright/test";
import { silentWav } from "./helpers/project-fixtures";
import { advance, button, controlledClock, imports, launch, openSetup, seedPreferences } from "./helpers/playtest";

test.use({ launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } });
const section = [
  "chart(120,4)", "tap(500,1,1)", "hold(1750,2,2,1600)",
  "skyarea(1800,16,32,10,20,32,12,1,2,1250,0)", "tap(2300,1,4)", "flick(2500,20,32,12,4)",
  "tap(3000,1,5)", "tap(3500,1,0)", "tap(12000,1,2)",
].join("\n");

async function setup(page: Page, backend = "canvas", text = section) {
  await controlledClock(page);
  await seedPreferences(page, { prerollUs: 0 });
  await imports(page, text, "Cut in Time", "/?visual-test=1&renderer=" + backend);
  await openSetup(page);
}

const mark = (page: Page, side: "起点" | "终点") => page.getByRole("slider", { name: "练习" + side, exact: true });
const start = (page: Page) => mark(page, "起点");
const end = (page: Page) => mark(page, "终点");
const value = async (page: Page, side: "起点" | "终点") => Number(await mark(page, side).getAttribute("aria-valuenow"));
const preview = (page: Page) => page.locator(".pt-field");
const rail = (page: Page) => page.locator(".pt-rail");
const repeat = (page: Page) => page.getByRole("checkbox", { name: "循环练习" });

async function at(page: Page, fraction: number) {
  const { x, y, width, height } = (await rail(page).boundingBox())!;
  return { x: x + width * fraction, y: y + height / 2 };
}

async function seek(page: Page, fraction: number, shift = false) {
  const { x, y } = await at(page, fraction);
  if (shift) await page.keyboard.down("Shift");
  await page.mouse.click(x, y);
  if (shift) await page.keyboard.up("Shift");
}

async function drag(page: Page, side: "起点" | "终点", fraction: number, release = true) {
  const thumb = (await mark(page, side).boundingBox())!;
  const { x, y } = await at(page, fraction);
  const offset = (side === "起点" ? -1 : 1) * thumb.width / 2;
  await page.mouse.move(thumb.x + thumb.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(x + offset, y, { steps: 8 });
  await advance(page, 0);
  if (release) await page.mouse.up();
}

for (const renderer of ["canvas", "webgl"]) {
  test(renderer + " follows both handles, seeks across silence and plays the selected notes only", async ({ page }) => {
    await setup(page, renderer);
    await expect(page.locator(".pt-shell")).toHaveAttribute("data-backend", renderer);
    await expect(preview(page)).toHaveAttribute("data-preview-us", "0");
    await expect(end(page)).toHaveAttribute("aria-valuenow", "12000001");
    await expect(repeat(page)).not.toBeChecked();
    await seek(page, .6);
    await expect(preview(page)).toHaveAttribute("data-preview-us", String(await value(page, "起点")));
    await expect(preview(page)).toHaveAttribute("data-visible-notes", "0");
    await expect(page.locator(".pt-start")).toContainText("从这里练到结尾");
    await drag(page, "起点", 1 / 6, false);
    const a = await value(page, "起点");
    expect(Math.abs(a - 2_000_000)).toBeLessThan(25_000);
    await expect(preview(page)).toHaveAttribute("data-preview-us", String(a));
    await expect(page.locator(".pt-start")).toBeDisabled();
    await page.mouse.up();
    await repeat(page).check();
    await drag(page, "终点", .24);
    expect(Math.abs(await value(page, "终点") - 2_880_000)).toBeLessThan(25_000);
    await expect(preview(page)).toHaveAttribute("data-preview-us", String(a));
    await expect(preview(page)).toHaveAttribute("data-visible-notes", "4");
    await expect(repeat(page)).toBeChecked();
    await end(page).press("PageUp");
    await expect(end(page)).toHaveAttribute("aria-valuenow", "3000000");
    await expect(page.locator(".pt-start")).toContainText("开始循环练习");
    await page.getByRole("button", { name: /^自动演示/ }).click();
    await launch(page);
    await expect(preview(page)).not.toHaveAttribute("data-preview-us", /.+/);
    await advance(page, 450);
    await expect(preview(page)).toHaveAttribute("data-holds", "1");
    await expect(preview(page)).toHaveAttribute("data-sky-status", "inside");
    await advance(page, 1600);
    await expect(page.locator(".pt-run-badge")).toContainText("第 2 轮");
    await button(page, "本轮后停止").click();
    await advance(page, 2500);
    await expect(page.locator(".pt-rest")).toBeVisible();
    await expect(page.locator(".pt-overview")).toHaveCount(0);
    await button(page, "练习记录").click();
    await page.getByLabel("判定筛选").selectOption("all");
    const records = page.locator(".pt-records tbody");
    await expect(records).toContainText("00:02.300");
    await expect(records).toContainText("00:02.500");
    for (const t of ["00:01.750", "00:01.800", "00:03.000", "00:03.500"]) await expect(records).not.toContainText(t);
    await page.keyboard.press("Escape");
    await button(page, "调整区间").click();
    await expect(preview(page)).toHaveAttribute("data-preview-us", String(a));
    await expect(end(page)).toHaveAttribute("aria-valuenow", "3000000");
    await expect(repeat(page)).toBeChecked();
    await button(page, "到结尾").click();
    await expect(start(page)).toHaveAttribute("aria-valuenow", String(a));
    await expect(end(page)).toHaveAttribute("aria-valuenow", "12000001");
    await button(page, "从头").click();
    await expect(repeat(page)).not.toBeChecked();
    await expect(start(page)).toHaveAttribute("aria-valuenow", "0");
    await expect(page.locator(".pt-start")).toContainText("开始全谱试玩");
  });
}

test("shows the last drag position on the first frame, including fast reversals", async ({ page }) => {
  await setup(page);
  const hit = await at(page, .04);
  const track = rail(page);
  await track.evaluate(el => el.addEventListener("pointerdown", event => {
    el.dataset.pointer = String((event as PointerEvent).pointerId);
  }, { once: true }));
  await page.mouse.move(hit.x, hit.y);
  await page.mouse.down();
  const samples = await track.evaluate(async el => {
    const box = el.getBoundingClientRect();
    const camera = document.querySelector<HTMLElement>(".pt-field")!;
    const start = el.querySelector('[data-handle="startUs"]')!;
    const readings = [];
    for (const ratio of [.05, .09, .18, .34, .58, .92, .44, .17, .06]) {
      for (const x of [.3, .4, ratio]) {
        el.dispatchEvent(new PointerEvent("pointermove", {
          bubbles: true, pointerType: "mouse", pointerId: Number(el.dataset.pointer),
          clientX: box.left + box.width * x, clientY: box.top + 8,
        }));
      }
      await new Promise(requestAnimationFrame);
      readings.push([ratio, Number(start.getAttribute("aria-valuenow")), Number(camera.dataset.previewUs)]);
    }
    return readings;
  });
  await page.mouse.up();
  for (const [ratio, handle, camera] of samples) {
    expect(camera).toBe(handle);
    expect(Math.abs(camera - ratio * 12_000_001)).toBeLessThan(2);
  }
});

test("zooms a passage in place for a finer drag and keeps the edited range when zooming out", async ({ page }) => {
  await setup(page);
  await expect(button(page, "放大选段")).toBeDisabled();
  await button(page, "自定义").click();
  await page.getByLabel("练习起点毫秒").fill("2000");
  await page.getByLabel("练习终点毫秒").fill("3000");
  await page.keyboard.press("Enter");
  await repeat(page).check();
  await button(page, "放大选段").click();
  await expect(start(page)).toHaveAttribute("aria-valuemin", "1750000");
  await expect(end(page)).toHaveAttribute("aria-valuemax", "3250000");
  await expect(start(page)).toHaveAttribute("aria-valuenow", "2000000");
  await expect(end(page)).toHaveAttribute("aria-valuenow", "3000000");
  await drag(page, "起点", .3);
  const a = await value(page, "起点");
  expect(Math.abs(a - 2_200_000)).toBeLessThan(4_000);
  await drag(page, "终点", .7);
  const b = await value(page, "终点");
  expect(Math.abs(b - 2_800_000)).toBeLessThan(4_000);
  await expect(preview(page)).toHaveAttribute("data-preview-us", String(a));
  await button(page, "显示全谱").click();
  await expect(start(page)).toHaveAttribute("aria-valuemin", "0");
  await expect(end(page)).toHaveAttribute("aria-valuemax", "12000001");
  await expect(start(page)).toHaveAttribute("aria-valuenow", String(a));
  await expect(end(page)).toHaveAttribute("aria-valuenow", String(b));
  await expect(repeat(page)).toBeChecked();
  await button(page, "放大选段").click();
  await button(page, "到结尾").click();
  await expect(button(page, "显示全谱")).toHaveCount(0);
  await expect(end(page)).toHaveAttribute("aria-valuenow", "12000001");
  await expect(start(page)).toHaveAttribute("aria-valuenow", String(a));

  // A free seek past B goes to the song end, even inside a detail view.
  await drag(page, "终点", .25);
  await button(page, "放大选段").click();
  const right = Number(await end(page).getAttribute("aria-valuemax"));
  const point = await at(page, .96);
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  const newStart = await value(page, "起点");
  expect(newStart).toBeGreaterThan(3_100_000);
  expect(newStart).toBeLessThan(right);
  await expect(preview(page)).toHaveAttribute("data-preview-us", String(newStart));
  await expect(end(page)).toHaveAttribute("aria-valuenow", "12000001");
  await expect(button(page, "显示全谱")).toBeVisible();
  await expect(end(page)).toBeInViewport({ ratio: 1 });
  await page.mouse.up();
  await expect(button(page, "显示全谱")).toHaveCount(0);
  await expect(start(page)).toHaveAttribute("aria-valuenow", String(newStart));
  await expect(end(page)).toHaveAttribute("aria-valuenow", "12000001");
  await expect(repeat(page)).toBeChecked();
});

test("keeps both ends reachable on a one-note cut, supports microsecond input, and restores a cancelled edit", async ({ page }) => {
  await setup(page);
  await page.locator(".pt-stamps time").last().click();
  await expect(page.getByLabel("练习终点毫秒")).toBeFocused();
  const a = page.getByLabel("练习起点毫秒");
  const b = page.getByLabel("练习终点毫秒");
  await a.fill("-520.123");
  await expect(preview(page)).toHaveAttribute("data-preview-us", "-520123");
  await b.fill("-521");
  await expect(preview(page)).toHaveAttribute("data-preview-us", "-520123");
  await expect(page.locator(".pt-start")).toBeDisabled();
  await page.keyboard.press("F9");
  await expect(page.locator(".pt-shell")).toHaveAttribute("data-phase", "setup");
  await expect(page.getByRole("alert")).toBeVisible();
  await b.press("Escape");
  await expect(preview(page)).toHaveAttribute("data-preview-us", "0");
  await expect(button(page, "从头")).toHaveAttribute("aria-pressed", "true");
  await button(page, "自定义").click();
  await a.fill("12000");
  await b.press("Enter");
  await expect(page.locator(".pt-range")).toContainText("00:12.000000 — 00:12.000001");
  await expect(preview(page)).toHaveAttribute("data-visible-notes", "1");
  const boxA = (await start(page).boundingBox())!;
  const boxB = (await end(page).boundingBox())!;
  expect(boxA.x + boxA.width).toBeLessThanOrEqual(boxB.x + 0.01);
  await drag(page, "起点", .35);
  expect(Math.abs(await value(page, "起点") - 4_200_000)).toBeLessThan(25_000);
  await drag(page, "终点", .8);
  expect(Math.abs(await value(page, "终点") - 9_600_000)).toBeLessThan(25_000);
  await seek(page, .9);
  await expect(end(page)).toHaveAttribute("aria-valuenow", "12000001");
  await button(page, "下一音符").click();
  await expect(start(page)).toHaveAttribute("aria-valuenow", "12000000");
  await expect(button(page, "下一音符")).toBeDisabled();
  await page.keyboard.press("F9");
  await expect(page.locator(".pt-hud")).toBeVisible();
  await expect(page.locator(".pt-shell")).toHaveAttribute("data-phase", "playing");
  await advance(page, 1000);
  await expect(page.locator(".pt-rest")).toContainText("1 个计分点");
});

test("cancels uncommitted drags on Escape, blur, capture loss and resize without entering the editor", async ({ page }) => {
  await setup(page);
  await seek(page, .6, true);
  const b = await value(page, "终点");
  expect(Math.abs(b - 7_200_000)).toBeLessThan(25_000);
  await repeat(page).check();
  for (const cancel of ["Escape", "blur", "lost", "resize"]) {
    await drag(page, "起点", .2, false);
    await expect(page.locator(".pt-practice")).toHaveAttribute("data-dragging", "true");
    await page.keyboard.press("F9");
    await page.keyboard.press("Enter");
    await expect(page.locator(".pt-shell")).toHaveAttribute("data-phase", "setup");
    if (cancel === "Escape") await page.keyboard.press("Escape");
    if (cancel === "blur") await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    if (cancel === "lost") {
      await rail(page).evaluate((node) => {
        for (let i = 0; i < 32; i++) if (node.hasPointerCapture(i)) node.releasePointerCapture(i);
      });
      await page.mouse.move(20, 20);
    }
    if (cancel === "resize") await page.setViewportSize({ width: 960, height: 640 });
    await expect(page.locator(".pt-practice")).toHaveAttribute("data-dragging", "false");
    await page.mouse.up();
    await expect(start(page)).toHaveAttribute("aria-valuenow", "0");
    await expect(end(page)).toHaveAttribute("aria-valuenow", String(b));
    await expect(preview(page)).toHaveAttribute("data-preview-us", "0");
    await expect(repeat(page)).toBeChecked();
  }
  await start(page).press("ArrowRight");
  await start(page).press("Shift+ArrowLeft");
  await expect(preview(page)).toHaveAttribute("data-preview-us", "99000");
  await button(page, "下一音符").click();
  await expect(start(page)).toHaveAttribute("aria-valuenow", "500000");
  await button(page, "下一音符").click();
  await expect(start(page)).toHaveAttribute("aria-valuenow", "1750000");
  await button(page, "上一音符").click();
  await expect(start(page)).toHaveAttribute("aria-valuenow", "500000");
  await end(page).press("End");
  await expect(end(page)).toHaveAttribute("aria-valuenow", "12000001");
  await start(page).press("Home");
  await expect(start(page)).toHaveAttribute("aria-valuenow", "0");
});

test.describe("touch input", () => {
  test.use({ hasTouch: true, deviceScaleFactor: 1.5, viewport: { width: 1024, height: 768 } });
  test("seeks right into the audio tail and drags B on the touch screen", async ({ page }) => {
    await controlledClock(page);
    await seedPreferences(page, { prerollUs: 0 });
    await imports(page, section, "Touch practice", "/?visual-test=1&renderer=canvas");
    await page.locator('input[accept*="audio"]').setInputFiles({
      name: "tail.wav", mimeType: "audio/wav", buffer: silentWav(24),
    });
    await expect(page.getByRole("button", { name: /tail\.wav/ })).toBeVisible();
    await openSetup(page);
    await expect(end(page)).toHaveAttribute("aria-valuenow", "24000000");
    const target = await at(page, .6);
    await page.touchscreen.tap(target.x, target.y);
    expect(Math.abs(await value(page, "起点") - 14_400_000)).toBeLessThan(65_000);
    await expect(preview(page)).toHaveAttribute("data-visible-notes", "0");
    const cdp = await page.context().newCDPSession(page);
    const grip = (await end(page).boundingBox())!;
    const y = grip.y + grip.height / 2;
    const x = (await at(page, .8)).x + grip.width / 2;
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart", touchPoints: [{ x: grip.x + grip.width / 2, y, id: 0 }],
    });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y, id: 0 }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect(page.locator(".pt-practice")).toHaveAttribute("data-dragging", "false");
    expect(Math.abs(await value(page, "终点") - 19_200_000)).toBeLessThan(65_000);
    await expect(page.locator(".pt-start")).toContainText("开始区间练习");
    await launch(page);
    await advance(page, 6000);
    await expect(page.locator(".pt-rest")).toContainText("区间内无计分点");
  });
});

function longSection() {
  const notes = ["chart(155,4)", "bpm(28000,180,3)", "track(29150,1.2)"];
  for (let i = 0; i < 192; i++) {
    const time = 1000 + i * 500;
    if (time >= 29000 && time <= 32000) continue;
    notes.push("tap(" + time + ",1," + ((i * 5) % 6) + ")");
    if (i % 5 === 0) notes.push("hold(" + (time + 100) + ",1,2,300)");
    if (i % 12 === 0) notes.push("skyarea(" + time + ",16,32,10,20,32,12,1,2,1300,0)");
    if (i % 6 === 1) notes.push("flick(" + (time + 150) + ",20,32,12,4)");
  }
  return [...notes, "hold(29500,2,2,940)", "skyarea(29500,15,32,11,21,32,11,1,2,1100,0)",
    "tap(30040,1,0)", "tap(30155,1,4)", "flick(30220,18,32,10,4)", "tap(30330,1,1)",
    "tap(30400,1,5)", "tap(30560,2,2)", "tap(30800,1,1)", "tap(30900,1,2)"].join("\n");
}

test("previews the cut inside a Hold and Field and leaves the editor selection, loop and history intact", async ({ page }) => {
  await controlledClock(page);
  await seedPreferences(page);
  await imports(page, longSection(), "Night Signal", "/?visual-test=1&renderer=canvas");
  const store = "/src/store/editorStore.ts";
  const before = await page.evaluate(async (path) => {
    const { useEditorStore } = await import(path) as typeof import("../src/store/editorStore");
    const state = useEditorStore.getState();
    state.applyTimeRangeSelection(26_500_000, 27_500_000);
    state.setLoopRange({ startUs: 30_100_000, endUs: 51_500_000 });
    state.setLoopEnabled(true);
    const { bundle, past, future, dirty, loopRange, loopEnabled, selectedIds } = useEditorStore.getState();
    return { bundle, past, future, dirty, loopRange, loopEnabled, selectedIds };
  }, store);
  await page.getByLabel("当前时间", { exact: true }).fill("15.125");
  await page.keyboard.press("Enter");
  await advance(page, 0);
  await openSetup(page);
  await button(page, "编辑光标").click();
  await expect(preview(page)).toHaveAttribute("data-preview-us", "15125000");
  await button(page, "选区").click();
  await expect(preview(page)).toHaveAttribute("data-preview-us", "26500000");
  await expect(end(page)).toHaveAttribute("aria-valuenow", "27500001");
  await button(page, "循环区间").click();
  await expect(repeat(page)).toBeChecked();
  await start(page).press("ArrowLeft");
  await expect(preview(page)).toHaveAttribute("data-preview-us", "30000000");
  await expect(repeat(page)).toBeChecked();
  await expect(button(page, "自定义")).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("heading", { name: "试玩准备" }).click();
  await page.mouse.move(1, 1);
  for (const [width, height] of [[1440, 900], [960, 640]]) {
    await page.setViewportSize({ width, height });
    await advance(page, 0);
    await expect(page).toHaveScreenshot("section-" + width + ".png", {
      animations: "disabled", maxDiffPixels: 650, timeout: 15_000,
    });
    for (const control of await page.locator(".pt-practice button, .pt-practice [role=slider], .pt-start").all()) {
      await expect(control).toBeInViewport({ ratio: 1 });
      expect(await control.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    }
  }
  await launch(page);
  await page.keyboard.press("Escape");
  await button(page, "重新准备").click();
  await expect(start(page)).toHaveAttribute("aria-valuenow", "30000000");
  await expect(end(page)).toHaveAttribute("aria-valuenow", "51500000");
  await expect(repeat(page)).toBeChecked();
  await button(page, "返回编辑器").click();
  await expect(page.getByTestId("perspective-editor")).toHaveAttribute("data-scene-ready", "true");
  await expect(page.getByLabel("当前时间", { exact: true })).toHaveValue("15.125");
  expect(await page.evaluate(async (path) => {
    const { useEditorStore } = await import(path) as typeof import("../src/store/editorStore");
    const { bundle, past, future, dirty, loopRange, loopEnabled, selectedIds } = useEditorStore.getState();
    return { bundle, past, future, dirty, loopRange, loopEnabled, selectedIds };
  }, store)).toEqual(before);
});
