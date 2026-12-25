import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { advance, button, controlledClock, imports, launch, mouseAt, openSetup, seedPreferences } from "./helpers/playtest";

test.use({ launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } });
test.setTimeout(90_000);

async function open(page: Page, renderer: string, mode: "auto" | "manual", text?: string, warning?: string) {
  await controlledClock(page);
  await seedPreferences(page, { mode, prerollUs: 0, keyHints: "always" });
  await imports(page, text ?? await readFile("tests/fixtures/edge-drills.spc", "utf8"),
    "Edge Drills", "/?visual-test=1&renderer=" + renderer);
  await openSetup(page);
  if (warning) await expect(page.locator(".pt-warning").filter({ hasText: warning })).toBeVisible();
  await launch(page);
  const field = page.locator(".pt-field");
  const hud = page.locator(".pt-hud");
  await expect(page.locator(".pt-shell")).toHaveAttribute("data-backend", renderer);
  const at = async (ms: number) => {
    const delta = 20_025 + ms - await page.evaluate(() => window.studioAudioMs);
    if (delta < 0) throw new Error("Test clock moved backwards");
    await advance(page, delta);
  };
  const shot = async (name: string) => {
    const path = renderer + "-" + name + ".png";
    await expect(page).toHaveScreenshot(path, { animations: "disabled", maxDiffPixels: 650, timeout: 15_000 });
  };
  return { field, hud, at, shot };
}

test("plays the entire drill with DOM keys and mouse and follows the actual stroke in results", async ({ page }) => {
  const { field, hud, at, shot } = await open(page, "webgl", "manual");
  await at(1000);
  await page.keyboard.down("d");
  let outgoing = "d";
  for (const ms of [1400, 1600, 1800, 2000, 2100, 2200, 2300, 2400, 2600, 2800]) {
    const incoming = outgoing === "d" ? "s" : "d";
    await at(ms);
    await page.keyboard.down(incoming);
    await at(ms + 12);
    await expect(field).toHaveAttribute("data-lanes", "12");
    await expect(field).toHaveAttribute("data-holds", "1");
    if (ms === 2000) {
      const support = page.locator(".pt-key-hints kbd[data-wide=true][data-active=true]");
      await expect(support).toHaveCount(2);
      await expect(support.first()).toHaveCSS("opacity", "1");
      await shot("transfer");
    }
    await page.keyboard.up(outgoing);
    await at(ms + 60);
    await expect(field).toHaveAttribute("data-lanes", incoming === "s" ? "4" : "8");
    if (ms === 2000) await shot("transfer-release");
    await expect(field).toHaveAttribute("data-holds", "1");
    outgoing = incoming;
  }
  await at(3000);
  await page.keyboard.up(outgoing);
  await mouseAt(page, .50);
  await expect(hud).toHaveAttribute("data-combo", "21");
  for (const [ms, x] of [[3800, .54], [4200, .46], [4600, .54], [4700, .46], [4800, .54], [4900, .46]]) {
    await at(ms);
    await mouseAt(page, x);
    await at(ms + 25);
    await expect(field).toHaveAttribute("data-sky-status", "inside");
    await expect(hud).toHaveAttribute("data-breaks", "0");
    if (ms === 4800) await shot("short-stroke");
  }
  await at(5600);
  await expect(hud).toHaveAttribute("data-combo", "37");
  await mouseAt(page, .1);
  for (const [ms, x] of [[6206, .5], [6212, .9], [6406, .5], [6412, .1], [6600, .9],
    [6850, .8], [6950, .6], [7050, .4], [7150, .2]]) {
    await at(ms);
    await mouseAt(page, x);
    await expect(field).toHaveAttribute("data-sky-status", "inside");
    if (ms === 6206) await shot("traverse");
  }
  await at(7400);
  await expect(hud).toHaveAttribute("data-combo", "50");
  await mouseAt(page, .08);
  for (let i = 0; i < 8; i++) {
    await at(7800 + i * 75);
    await mouseAt(page, .17 + .1 * i);
  }
  await at(8700);
  await mouseAt(page, .47);
  for (let i = 0; i < 8; i++) {
    await at(9000 + i * 75);
    await mouseAt(page, i % 2 ? .47 : .53);
  }
  await at(9560);
  await expect(hud).toHaveAttribute("data-combo", "66");
  await expect(hud).toHaveAttribute("data-breaks", "0");
  await at(10_100);
  await expect(page.locator(".pt-result")).toContainText("100,000,066");
  await button(page, "判定记录").click();
  await expect(page.locator(".pt-record-list tbody tr")).toHaveCount(66);
  await page.getByLabel("音符筛选").selectOption("tap");
  await expect(page.locator(".pt-handoff")).toContainText("多轨同时按住 12 ms · 全松 0 ms");
  await expect(page.locator(".pt-handoff text")).toHaveText(["2 S", "3 D"]);
  await shot("handoff-review");
  await page.getByLabel("音符筛选").selectOption("flick");
  await expect(page.locator(".pt-record-list tbody tr")).toHaveCount(26);
  await button(page, "划动 0.0 ms").click();
  await expect(page.locator(".pt-sample")).toContainText("有效右划");
  await expect(page.locator(".pt-field-readout")).toContainText("43.0% – 57.0% · 区内 · 安全 300.0 ms");
  await expect(page.locator(".pt-field-overlay")).toHaveCount(1);
  await shot("brush-review");
  await page.locator(".pt-record-list tbody tr").last().click();
  await expect(page.locator(".pt-field-overlay")).toHaveCount(0);
});

for (const renderer of ["webgl", "canvas"]) {
  test("shows alternating hands and a constrained assisted cursor in " + renderer, async ({ page }) => {
    const { field, hud, at, shot } = await open(page, renderer, "auto");
    for (const [ms, bits] of [[1200, 8], [1400, 12], [1475, 4], [1600, 12], [1699, 8], [2100, 12], [2175, 4]]) {
      await at(ms);
      await expect(field).toHaveAttribute("data-lanes", String(bits));
      await expect(field).toHaveAttribute("data-holds", "1");
      await expect(page.locator(".pt-key-hints kbd[data-active=true]")).toHaveCount(bits === 12 ? 2 : 1);
    }
    let last = .50;
    for (const ms of [3756, 3800, 3844]) {
      await at(ms);
      const x = Number(await field.getAttribute("data-cursor"));
      expect(x).toBeGreaterThan(last);
      expect(x).toBeLessThanOrEqual(.55);
      await expect(field).toHaveAttribute("data-sky-status", "inside");
      last = x;
    }
    await at(6206);
    await expect(field).toHaveAttribute("data-cursor", "0.50000");
    await at(6212);
    await expect(field).toHaveAttribute("data-cursor", "0.90000");
    await at(6599);
    await expect(field).toHaveAttribute("data-cursor", "0.10000");
    await at(6600);
    await expect(field).toHaveAttribute("data-cursor", "0.90000");
    await at(8110);
    await shot("same-direction");
    await at(9250);
    await shot("reversals");
    await at(9600);
    await expect(hud).toHaveAttribute("data-combo", "66");
  });
}

test("carries the red penalty through a 1 ms join and several horizontal jumps", async ({ page }) => {
  const { at, field, hud, shot } = await open(page, "canvas", "manual", [
    "chart(150,4)", "skyarea(600,10,100,16,10,100,16,0,0,200,1)",
    "skyarea(801,10,100,16,90,100,16,0,0,12,1)", "skyarea(813,90,100,16,90,100,16,0,0,147,1)",
    "skyarea(960,90,100,16,10,100,16,0,0,12,1)", "skyarea(972,10,100,16,10,100,16,0,0,148,1)",
    "skyarea(1120,10,100,16,50,100,16,0,0,190,1)", "skyarea(1310,50,100,16,50,100,16,0,0,450,1)",
  ].join("\n"));
  await at(750);
  await expect(field).toHaveAttribute("data-sky-status", "broken");
  await at(800.5);
  await expect(field).toHaveAttribute("data-sky-status", "broken");
  await expect(hud).toHaveAttribute("data-breaks", "1");
  await at(806);
  await shot("locked-traverse");
  await at(1150);
  await mouseAt(page, .40);
  await at(1249.999);
  await expect(field).toHaveAttribute("data-sky-status", "broken");
  await at(1250);
  await expect(field).toHaveAttribute("data-sky-status", "inside");
  await expect(hud).toHaveAttribute("data-breaks", "5");
  await at(1320);
  await expect(hud).toHaveAttribute("data-combo", "1");
});

async function expectNoOverlap(page: Page) {
  const rect = await page.locator(".pt-hud").evaluate(el => {
    const bottom = el.querySelector(".pt-combo")!.getBoundingClientRect().bottom;
    const groups = Array.from(el.querySelectorAll(".pt-verdict:not([hidden])")).map(e => ({
      top: e.querySelector("small")!.getBoundingClientRect().top,
      bottom: e.querySelector("b")!.getBoundingClientRect().bottom,
    })).sort((a, b) => a.top - b.top);
    return { bottom, groups };
  });
  expect(rect.groups).toHaveLength(2);
  expect(rect.bottom).toBeLessThan(rect.groups[0].top);
  expect(rect.groups[0].bottom).toBeLessThan(rect.groups[1].top);
}

test("distinguishes a successful S tap from the interrupted SD hold in a compact window", async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 640 });
  const { at, hud, shot } = await open(page, "canvas", "manual",
    "chart(150,4)\nhold(1000,2,2,1000)\ntap(1200,1,2)");
  await at(1000);
  await page.keyboard.down("d");
  await at(1160);
  await page.keyboard.up("d");
  await at(1175);
  await page.keyboard.down("s");
  await at(1190);
  await expect(hud).toHaveAttribute("data-combo", "3");
  const labels = page.locator(".pt-verdict:visible");
  await expect(labels.filter({ hasText: "TAP" })).toContainText("EXACT");
  await expect(labels.filter({ hasText: "HOLD" })).toContainText("NEAR");
  await expectNoOverlap(page);
  await shot("split-handoff");
  await at(2400);
  await button(page, "判定记录").click();
  await expect(page.locator(".pt-handoff")).toContainText("全松 15 ms");
  await expect(page.locator(".pt-handoff")).toContainText("全松时刻 00:01.160000");
  await shot("gap-review");
});

test("compares a correct direction with Field overshoot and lockout in one record", async ({ page }) => {
  const { at, shot } = await open(page, "canvas", "manual", [
    "chart(150,4)", "skyarea(600,50,100,10,50,100,10,0,0,1200,1)",
    "flick(1000,62,100,20,4)", "flick(1175,50,100,20,16)",
  ].join("\n"));
  await at(1000);
  await mouseAt(page, .75);
  await at(1175);
  await mouseAt(page, .50);
  await at(2100);
  await button(page, "判定记录").click();
  await page.getByLabel("判定筛选").selectOption("all");
  await page.getByLabel("音符筛选").selectOption("flick");
  const record = page.locator(".pt-detail");
  await button(page, "划动 0.0 ms").click();
  await expect(record).toContainText("有效右划");
  await expect(record.locator(".pt-field-readout")).toContainText("越界 · 安全 300.0 ms");
  await record.locator(".pt-trace-probe").press("ArrowRight");
  await expect(record.locator(".pt-field-readout")).toContainText(/越界 · 安全 29/);
  await page.locator(".pt-record-list tbody tr").nth(1).click();
  await button(page, "划动 0.0 ms").click();
  await expect(record).toContainText("有效左划");
  await expect(record.locator(".pt-field-readout")).toContainText("区内 · 强制失误剩余 475.0 ms");
  await expect(record.locator(".pt-field-readout")).toHaveAttribute("data-broken", "true");
  await shot("penalty-review");
  for (const [width, height] of [[1440, 900], [1366, 768], [1280, 720], [1024, 768], [960, 640]]) {
    await page.setViewportSize({ width, height });
    const clip = await record.evaluate(el => {
      const readout = el.querySelector(".pt-field-readout")!.getBoundingClientRect();
      const view = el.getBoundingClientRect();
      return Math.max(readout.bottom - view.bottom, view.top - readout.top, el.scrollWidth - el.clientWidth);
    });
    expect.soft(clip, width + "×" + height + " shows the penalty without scrolling").toBe(0);
    if (width === 960) await shot("compact-penalty-review");
  }
});

test("shows a successful Flick separately from the broken Field at the same point", async ({ page }) => {
  const { at, field, shot } = await open(page, "webgl", "manual", [
    "chart(150,4)", "skyarea(600,50,100,10,50,100,10,0,0,1200,1)", "flick(1000,50,100,10,4)",
  ].join("\n"));
  await at(600);
  await mouseAt(page, .2);
  await at(1000);
  await mouseAt(page, .54);
  await at(1020);
  await expect(field).toHaveAttribute("data-sky-status", "broken");
  const labels = page.locator(".pt-verdict:visible");
  await expect(labels).toHaveCount(2);
  await expect(labels.filter({ hasText: "FIELD" })).toContainText("BREAK");
  await expect(labels.filter({ hasText: "FLICK" })).toContainText("EXACT");
  await expectNoOverlap(page);
  await shot("split-feedback");
  await at(1250);
  await expect(field).toHaveAttribute("data-sky-status", "inside");
});

test("seeks the right packet after a rapid reversal at one DOM timestamp", async ({ page }) => {
  const { at } = await open(page, "canvas", "manual",
    "chart(150,4)\nflick(1000,50,100,20,4)\nflick(1000,50,100,20,16)");
  await at(1000);
  await mouseAt(page, .8);
  await mouseAt(page, .2);
  await at(1500);
  await button(page, "判定记录").click();
  await page.getByLabel("判定筛选").selectOption("all");
  const rows = page.locator(".pt-record-list tbody tr");
  await expect(rows).toHaveCount(2);
  for (const [i, expected] of ["有效右划，落点区外", "有效左划，落点区外"].entries()) {
    await rows.nth(i).click();
    await button(page, "划动 0.0 ms").click();
    await expect(page.locator(".pt-sample")).toContainText(expected);
  }
});

test("keeps every rapid reversal in a late coalesced DOM batch and corrects the visible misses", async ({ page }) => {
  const times = Array.from({ length: 16 }, (_, i) => 1000 + 16 * i);
  const { field, hud, at, shot } = await open(page, "webgl", "manual", [
    "chart(150,4)", "skyarea(600,50,100,16,50,100,16,0,0,1250,1)",
    ...times.map((t, i) => "flick(" + t + ",50,100,12," + (i % 2 ? 16 : 4) + ")"),
  ].join("\n"));
  await at(1245);
  await expect(hud).toHaveAttribute("data-breaks", "3");
  await field.evaluate((el, timestamps) => {
    const left = Number(el.getAttribute("data-sky-left"));
    const width = Number(el.getAttribute("data-sky-right")) - left;
    const packets = timestamps.map((t, i) => ({
      clientX: left + width * (i % 2 ? .47 : .53), movementX: 0, timeStamp: 20_025 + t,
    }));
    const batch = new PointerEvent("pointerrawupdate", { pointerType: "mouse", clientX: packets.at(-1)!.clientX });
    Object.defineProperty(batch, "getCoalescedEvents", { value: () => packets.reverse() });
    window.dispatchEvent(batch);
    window.dispatchEvent(new PointerEvent("pointermove", { pointerType: "mouse", clientX: left + width * .47 }));
  }, times);
  await at(1246);
  await expect(hud).toHaveAttribute("data-combo", "19");
  await expect(hud).toHaveAttribute("data-breaks", "0");
  await expect(field).toHaveAttribute("data-sky-status", "inside");
  await expect(field).toHaveAttribute("data-cursor", "0.47000");
  await expect(page.locator(".pt-verdict:visible")).toHaveCount(1);
  await shot("late-batch");
  await at(2200);
  await expect(page.locator(".pt-result")).toContainText("100,000,023");
  await button(page, "判定记录").click();
  await page.getByLabel("音符筛选").selectOption("flick");
  await expect(page.locator(".pt-record-list tbody tr")).toHaveCount(16);
});

test("does not paint an inverted strip as a playable Field", async ({ page }) => {
  const { field, hud, at, shot } = await open(page, "canvas", "manual", [
    "chart(150,4)", "skyarea(600,10,100,8,90,100,8,1,2,400,1)",
  ].join("\n"), "1 个 SkyArea 分段的边界交叉");
  await at(500);
  await mouseAt(page, .10);
  await at(600);
  await expect(field).toHaveAttribute("data-sky-status", "inside");
  await at(705);
  await mouseAt(page, .32);
  await expect(field).toHaveAttribute("data-sky-status", "safe");
  await shot("crossed-edges");
  await at(800);
  await mouseAt(page, .5);
  await expect(field).toHaveAttribute("data-sky-status", "broken");
  await expect(hud).toHaveAttribute("data-breaks", "1");
  await at(1500);
  await button(page, "判定记录").click();
  const first = page.locator(".pt-record-list tbody tr").first();
  await expect(first).toContainText("边界交叉");
  await first.click();
  await expect(page.locator(".pt-sample")).toContainText("当前无可接范围");
});

test("explains relative swipes at the edge without moving the Field contact", async ({ page }) => {
  await controlledClock(page, { scriptedLock: true });
  await seedPreferences(page, { pointerMode: "relative", sensitivity: 1, mode: "manual", prerollUs: 0 });
  await imports(page, [
    "chart(150,4)", "skyarea(600,5,100,10,5,100,10,0,0,800,1)", "flick(1000,10,100,10,16)",
  ].join("\n"), "Edge contact", "/?visual-test=1&renderer=canvas");
  await openSetup(page);
  await launch(page);
  await expect.poll(() => page.evaluate(() => document.pointerLockElement?.className)).toBe("pt-field");
  const field = page.locator(".pt-field");
  for (const [dt, movementX] of [[425, -1040], [600, -120]]) {
    await advance(page, dt);
    await field.evaluate((el, movementX) => el.dispatchEvent(new PointerEvent("pointerrawupdate",
      { pointerType: "mouse", movementX, bubbles: true })), movementX);
    await advance(page, 0);
    await expect(field).toHaveAttribute("data-cursor", "0.00000");
  }
  await advance(page, 25);
  await expect(field).toHaveAttribute("data-sky-status", "inside");
  await expect(page.locator(".pt-hud")).toHaveAttribute("data-breaks", "0");
  await advance(page, 800);
  await button(page, "判定记录").click();
  await page.getByLabel("音符筛选").selectOption("flick");
  await button(page, "划动 0.0 ms").click();
  await expect(page.locator(".pt-sweep-readout")).toHaveText("贴边划动 · 原始位置 -8.0% · 判定扫过 6.0% → 0.0%");
  await expect(page.locator(".pt-field-readout")).toContainText("区内 · 安全 300.0 ms");
  await expect(page).toHaveScreenshot("canvas-edge-sweep.png", { animations: "disabled", maxDiffPixels: 650, timeout: 15_000 });
});

test("keeps subpixel reversals and restrained strokes in order with Chromium pointer lock", async ({ page }) => {
  await controlledClock(page, { scriptedLock: true });
  await seedPreferences(page, { pointerMode: "relative", sensitivity: .6671, mode: "manual", prerollUs: 0 });
  const times = Array.from({ length: 16 }, (_, i) => 1400 + i * 40);
  await imports(page, [
    "chart(150,4)", "flick(1000,50,100,10,4)", "skyarea(1360,50,100,10,50,100,10,0,0,800,1)",
    ...times.map((t, i) => "flick(" + t + "," + (i % 2 ? "38,100,20,16" : "62,100,20,4") + ")"),
  ].join("\n"), "Locked brushes", "/?visual-test=1&renderer=canvas");
  await openSetup(page);
  await launch(page);
  await expect.poll(() => page.evaluate(() => document.pointerLockElement?.className)).toBe("pt-field");
  const field = page.locator(".pt-field");
  const hud = page.locator(".pt-hud");
  const send = (moves: number[][]) => field.evaluate((element, packets) => {
    for (const [ms, movementX] of packets) {
      const e = new PointerEvent("pointerrawupdate", { bubbles: true, pointerType: "mouse", movementX });
      Object.defineProperty(e, "timeStamp", { value: 20_025 + ms });
      element.dispatchEvent(e);
    }
  }, moves);
  // The +3 packet alone rounds to 1001. With the earlier -4 included
  // its actual displacement is 1000 and falls short of a valid Flick.
  await advance(page, 1030);
  await send([[1000, 3], [999, -4]]);
  await advance(page, 230);
  await expect(field).toHaveAttribute("data-cursor", "0.49967");
  await expect(hud).toHaveAttribute("data-breaks", "1");
  await advance(page, 790);
  // Deliberately arrive in two interleaved groups. These are synthetic
  // samples, independent of the physical mouse reporting rate.
  const packets = times.map((t, i) => [t, !i ? 105 : i % 2 ? -210 : 210]);
  await send(packets.filter((_, i) => i % 2));
  await advance(page, 1);
  await send(packets.filter((_, i) => !(i % 2)));
  await advance(page, 1);
  await expect(field).toHaveAttribute("data-cursor", "0.46464");
  await expect(field).toHaveAttribute("data-sky-status", "inside");
  await expect(hud).toHaveAttribute("data-breaks", "1");
  await expect(hud).toHaveAttribute("data-combo", "19");
  await advance(page, 600);
  await expect(page.locator(".pt-result")).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.pointerLockElement)).toBeNull();
});
