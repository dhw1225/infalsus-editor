import { expect, test } from "@playwright/test";
import { advance, button, controlledClock, imports, launch, openSetup, seedPreferences } from "./helpers/playtest";
import { PLAYTEST_STORAGE_KEY } from "../src/playtest/preferences";

test.use({ launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } });

for (const backend of ["canvas", "webgl"]) {
  test(backend + " moves the SKY marker within the input callback, independent of scene submission", async ({ page }) => {
    await controlledClock(page);
    await seedPreferences(page, { prerollUs: 0, pointerMode: "absolute", visualOffsetUs: 125_000 });
    await imports(page, "chart(120,4)\nflick(1000,24,32,4,4)\ntap(4000,1,1)",
      "Reversal", "/?visual-test=1&renderer=" + backend);
    await openSetup(page);
    await launch(page);
    await advance(page, 1025);
    const field = page.locator(".pt-field");
    await expect(page.locator(".pt-shell")).toHaveAttribute("data-backend", backend);
    for (const width of [1280, 1920]) {
      await page.setViewportSize({ width, height: 720 });
      await advance(page, 0);
      const readings = await field.evaluate(host => {
        const marker = host.querySelector<HTMLElement>(".pt-sky-marker")!;
        const left = Number(host.dataset.skyLeft);
        const length = Number(host.dataset.skyRight) - left;
        const original = host.dataset.cursor;
        const offsets: number[] = [];
        // No yields in this loop. Waiting for an audio quantum or RAF would
        // leave the actual projection at the previous point.
        for (const x of [.51, .55, .66, .88, 1.1, .83, .6, .2, -.15, .1, .48]) {
          host.dispatchEvent(new PointerEvent("pointerrawupdate", {
            bubbles: true, pointerType: "mouse", clientX: left + length * x,
          }));
          const expected = left + length * Math.max(0, Math.min(1, x));
          offsets.push(Math.abs(marker.getBoundingClientRect().x - expected));
        }
        return { original, lastSubmitted: host.dataset.cursor, offsets };
      });
      expect(readings.original).toBe(readings.lastSubmitted);
      expect(Math.max(...readings.offsets)).toBeLessThan(.1);
      await advance(page, 1);
      await expect(field).toHaveAttribute("data-cursor", "0.48000");
      await expect(page.locator(".pt-hud")).toHaveAttribute("data-combo", "1");
    }
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeVisible();
    await field.evaluate(host => host.dispatchEvent(new PointerEvent("pointermove", {
      bubbles: true, pointerType: "mouse", clientX: 0,
    })));
    expect(await field.evaluate(host => {
      const left = Number(host.dataset.skyLeft);
      return (host.querySelector(".pt-sky-marker")!.getBoundingClientRect().x - left) /
        (Number(host.dataset.skyRight) - left);
    })).toBeCloseTo(.48, 4);
    await button(page, "重新准备").click();
    await expect(field).toHaveAttribute("data-cursor", "0.50000");
    await expect(field.locator(".pt-sky-marker")).toHaveCount(1);
  });
}

test("saves the raw mouse preference, updates the input check and follows fast relative moves before a frame", async ({ page }) => {
  await controlledClock(page, { scriptedLock: true });
  await seedPreferences(page, { pointerMode: "relative", prerollUs: 0 });
  await imports(page, "chart(120,4)\ntap(5000,1,0)", "Lock", "/?visual-test=1&renderer=canvas");
  await openSetup(page);
  await button(page, "试玩设置").click();
  const raw = page.getByLabel("原始鼠标输入");
  await expect(raw).toBeChecked();
  await raw.uncheck();
  await button(page, "保存设置").click();
  await expect.poll(() => page.evaluate(key => JSON.parse(localStorage.getItem(key) || "{}").unadjustedMovement,
    PLAYTEST_STORAGE_KEY)).toBe(false);
  await button(page, "试玩设置").click();
  await expect(raw).not.toBeChecked();
  await button(page, "输入检查").click();
  await button(page, "开始检查").click();
  await expect(page.locator(".pt-input-check")).toContainText("已锁定 · 系统位移");
  const rail = page.locator(".pt-check-rail");
  const location = await rail.evaluate(el => {
    window.dispatchEvent(new PointerEvent("pointerrawupdate", { pointerType: "mouse", movementX: 300 }));
    return el.style.getPropertyValue("--cursor");
  });
  expect(location).toBe("65%");
  await page.evaluate(() => document.exitPointerLock());
  await expect(page.locator(".pt-input-check")).toHaveAttribute("data-running", "false");
  await button(page, "键盘与鼠标").click();
  await raw.check();
  await button(page, "保存设置").click();
  await launch(page);
  await expect.poll(() => page.evaluate(() => document.pointerLockElement?.className)).toBe("pt-field");
  const field = page.locator(".pt-field");
  const measured = await field.evaluate(host => {
    const left = Number(host.dataset.skyLeft);
    const width = Number(host.dataset.skyRight) - left;
    const marker = host.querySelector(".pt-sky-marker")!;
    return [20, 80, 300, 400, -700, -900, 800].map(movementX => {
      for (const type of ["pointerrawupdate", "pointermove"]) {
        window.dispatchEvent(new PointerEvent(type, { pointerType: "mouse", movementX }));
      }
      return (marker.getBoundingClientRect().x - left) / width;
    });
  });
  const expected = [.51, .55, .7, .9, .55, .1, .5];
  measured.forEach((x, i) => expect(x).toBeCloseTo(expected[i], 4));
  await advance(page, 20);
  await expect(field).toHaveAttribute("data-cursor", "0.50000");
});
