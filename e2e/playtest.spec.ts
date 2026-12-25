import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { advance, button, controlledClock, imports, launch, mouseAt, openSetup, playChart, seedPreferences, stopInputPanel, testInputPanel } from "./helpers/playtest";
import { PLAYTEST_STORAGE_KEY } from "../src/playtest/preferences";
import { portableProject, silentWav } from "./helpers/project-fixtures";

test.setTimeout(65_000);

const canvas = "/?visual-test=1&renderer=canvas";
const storePath = "/src/store/editorStore.ts";
const cursorPath = "/src/store/playbackPositionStore.ts";
const editor = (page: Page) => page.getByTestId("perspective-editor");

async function editorState(page: Page) {
  return page.evaluate(async ([store, cursor]) => {
    const { useEditorStore } = await import(store) as typeof import("../src/store/editorStore");
    const { playbackPositionUs } = await import(cursor) as typeof import("../src/store/playbackPositionStore");
    const { bundle, dirty, past, future, activeDifficulty, tool, selectedIds, activeSkyAreaSegmentId, skyAreaSegmentScopeId,
      timelineView, loopRange, loopEnabled, timeRangeStartUs, timeRangeEndUs, playing } = useEditorStore.getState();
    return { bundle, dirty, past, future, activeDifficulty, tool, selectedIds, activeSkyAreaSegmentId,
      skyAreaSegmentScopeId, timelineView, loopRange, loopEnabled, timeRangeStartUs, timeRangeEndUs, playing,
      position: playbackPositionUs() };
  }, [storePath, cursorPath]);
}

async function fixture(page: Page, spc = playChart) {
  await controlledClock(page);
  await seedPreferences(page);
  await imports(page, spc, undefined, canvas);
}

async function results(page: Page) {
  await expect(page.locator(".pt-result")).toBeVisible();
  await expect(page.locator(".pt-hud")).toHaveCount(0);
  await expect(page.locator(".pt-overview")).toBeVisible();
  await expect(page.locator(".pt-record-list")).toHaveCount(0);
  await expect(page.locator(".pt-distribution button")).toHaveCount(4);
  return page.locator(".pt-result");
}

async function practiceLog(page: Page) {
  await expect(page.locator(".pt-rest")).toBeVisible();
  await expect(page.locator(".pt-result")).toHaveCount(0);
  await expect(page.locator(".pt-hud")).toHaveCount(0);
  await button(page, "练习记录").click();
  await expect(button(page, "全谱总览")).toHaveCount(0);
  await expect(page.locator(".pt-rank")).toHaveCount(0);
  return page.getByRole("region", { name: "练习记录" });
}

test("checks device input without starting a chart and releases keys on blur, timeout and tab changes", async ({ page }) => {
  await fixture(page);
  await page.setViewportSize({ width: 960, height: 640 });
  await openSetup(page);
  await button(page, "试玩设置").click();
  await testInputPanel(page);
  await stopInputPanel(page);
  const panel = page.locator(".pt-input-check");
  await expect(panel).toBeInViewport({ ratio: 1 });
  await button(page, "重新检查").click();
  await page.keyboard.down("Space");
  await expect(panel.locator("[data-held=true]")).toHaveCount(1);
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page.keyboard.up("Space");
  await expect(panel).toHaveAttribute("data-running", "false");
  await expect(panel.locator("[data-held=true]")).toHaveCount(0);
  await button(page, "重新检查").click();
  await advance(page, 30_001);
  await expect(panel).toHaveAttribute("data-running", "false");
  await expect(panel).toContainText("30 / 30 s");
  await button(page, "重新检查").click();
  await button(page, "键盘与鼠标").click();
  const extra = button(page, "第 2 轨备用键");
  await extra.click();
  await page.keyboard.press("g");
  await expect(extra).toHaveText("G");
  await button(page, "输入检查").click();
  await button(page, "开始检查").click();
  await page.keyboard.down("a");
  await page.keyboard.down("g");
  await page.keyboard.up("a");
  await expect(panel.locator("[data-held=true]")).toHaveCount(1);
  await page.keyboard.up("g");
  await button(page, "停止并统计").click();
  await expect(panel).toContainText("最多同时 1 轨");
  await button(page, "取消").click();
  await expect(page.locator(".pt-shell")).toHaveAttribute("data-phase", "setup");
  await page.keyboard.press("F9");
  await expect(page.locator(".pt-shell")).toHaveAttribute("data-phase", "countdown");
  await advance(page, 2575);
  await page.keyboard.press("a");
  await advance(page, 24);
  await expect(page.locator(".pt-hud")).toHaveAttribute("data-combo", "1");
});

test("uses the actual pointer lock lifecycle for input checks, even with both sides assisted", async ({ page }) => {
  await seedPreferences(page, { pointerMode: "relative", mode: "auto" });
  await imports(page, undefined, undefined, canvas);
  await openSetup(page);
  await button(page, "试玩设置").click();
  await button(page, "输入检查").click();
  const panel = page.locator(".pt-input-check");
  await button(page, "开始检查").click();
  await expect.poll(() => page.evaluate(() => document.pointerLockElement?.className)).toBe("pt-input-check");
  await page.keyboard.press("f");
  await page.mouse.move(940, 640);
  await page.mouse.move(305, 620, { steps: 5 });
  await expect(panel).toContainText("最多同时 1 轨");
  await expect(panel).toContainText(/pointerrawupdate|pointermove/);
  await page.evaluate(() => document.exitPointerLock());
  await expect(panel).toHaveAttribute("data-running", "false");
  await page.evaluate(() => {
    HTMLElement.prototype.requestPointerLock = () => Promise.reject(new Error("user denied"));
  });
  await button(page, "重新检查").click();
  await expect(panel).toContainText("已回退到绝对位置");
  await button(page, "取消").click();
  await expect.poll(() => page.evaluate(() => document.pointerLockElement)).toBeNull();
  await expect(page.locator(".pt-shell")).toHaveAttribute("data-phase", "setup");
  await expect(page.getByRole("button", { name: /^自动演示/ })).toHaveAttribute("aria-pressed", "true");
});

test("compares completed manual runs in this workspace only, excluding replays and auto", async ({ page }) => {
  await fixture(page, "chart(120,4)\ntap(550,1,1)");
  await page.setViewportSize({ width: 960, height: 640 });
  await openSetup(page);
  await launch(page);
  await advance(page, 4400);
  const report = await results(page);
  const comparison = report.locator(".pt-comparison");
  await expect(comparison).toHaveCount(0);
  await button(page, "重新试玩").click();
  await advance(page, 2575);
  await page.keyboard.press("a");
  await advance(page, 1800);
  await results(page);
  await expect(comparison).toHaveText("此前最佳 0 +100,000,001");
  await button(page, "回放本轮").click();
  await advance(page, 4400);
  await results(page);
  await expect(comparison).toHaveCount(0);
  await button(page, "重新试玩").click();
  await advance(page, 4400);
  await results(page);
  await expect(comparison).toHaveText("此前最佳 100,000,001 -100,000,001");
  await expect(comparison).toBeInViewport({ ratio: 1 });
  await button(page, "重新准备").click();
  await page.getByRole("button", { name: /^自动演示/ }).click();
  await launch(page);
  await advance(page, 4400);
  await results(page);
  await expect(comparison).toHaveCount(0);
  await button(page, "返回编辑器").click();
  await openSetup(page);
  await page.getByRole("button", { name: /^全手动/ }).click();
  await launch(page);
  await advance(page, 4400);
  await results(page);
  await expect(comparison).toHaveCount(0);
});

test("uses all six DOM keys, a hand-off and two-way mouse swipes while tracking SKY, then replays the recording", async ({ page }) => {
  await fixture(page);
  const before = await editorState(page);
  await openSetup(page);
  await expect(page.locator(".pt-note")).toHaveText("未添加音乐，仍可试玩。");
  await expect(page.locator(".pt-note")).toHaveAttribute("data-tip", "静默时钟");
  await launch(page);
  const field = page.locator(".pt-field");
  const hud = page.locator(".pt-hud");
  // Physical DOM input, no calls into the simulation. 2 s pre-roll and a 25 ms audio lead.
  await advance(page, 2025 + 539);
  await page.keyboard.press("a");
  await advance(page, 261);
  await page.keyboard.down("s");
  await advance(page, 50);
  await expect(field).toHaveAttribute("data-holds", "1");
  await expect(field).toHaveAttribute("data-lanes", "4");
  await expect(field).toHaveAttribute("data-sky-status", "inside");
  await page.keyboard.down("d");
  await page.keyboard.up("s");
  await advance(page, 263);
  await expect(field).toHaveAttribute("data-lanes", "8");
  await page.keyboard.press("f");
  await advance(page, 137);
  await page.keyboard.press("ShiftLeft");
  await advance(page, 100);
  await mouseAt(page, 0.63);
  await advance(page, 275);
  await page.keyboard.press("Space");
  await advance(page, 175);
  await page.keyboard.press("a");
  await advance(page, 100);
  await mouseAt(page, 0.54);
  await advance(page, 100);
  await page.keyboard.press("f");
  await advance(page, 50);
  await page.keyboard.down("s");
  await page.keyboard.up("d");
  await advance(page, 250);
  await page.keyboard.press("d");
  await page.keyboard.up("s");
  await advance(page, 20);
  await page.keyboard.press("ShiftLeft");
  await advance(page, 80);
  await page.keyboard.down("a");
  await advance(page, 350);
  await mouseAt(page, 0.03);
  await advance(page, 75);
  await page.keyboard.press("f");
  await advance(page, 175);
  await mouseAt(page, 0.53);
  await advance(page, 35);
  await page.keyboard.up("a");
  await expect(hud).toHaveAttribute("data-judged", "31");
  await expect(hud).toHaveAttribute("data-combo", "31");
  await expect(hud).toHaveAttribute("data-breaks", "0");
  await advance(page, 300);
  const result = await results(page);
  await expect(result).toContainText("100,000,031");
  await expect(result).toContainText("Perfect Dive");
  await button(page, "判定记录").click();
  await expect(result.locator(".pt-record-list tbody tr")).toHaveCount(31);
  const grades = await result.locator(".pt-record-list tbody tr").allTextContents();
  await page.getByLabel("音符筛选").selectOption("flick");
  await expect(result.locator(".pt-record-list tbody tr")).toHaveCount(3);
  await expect(result.locator(".pt-detail")).toContainText("目标方向 向右");
  await expect(result.locator(".pt-trace svg")).toBeVisible();
  const probe = page.getByRole("slider", { name: "检查轨迹采样点" });
  await probe.focus();
  const originalIndex = await probe.getAttribute("aria-valuenow");
  await probe.press("Home");
  await expect(probe).toHaveAttribute("aria-valuenow", "0");
  await probe.press("ArrowRight");
  await expect(probe).toHaveAttribute("aria-valuenow", "1");
  await probe.press("Enter");
  await expect(probe).toHaveAttribute("aria-valuenow", originalIndex!);
  await expect(result.locator(".pt-sample")).toContainText("00:01.350000");
  await button(page, "时间分析").click();
  await expect(result.locator(".pt-analysis-head")).toContainText("14 次");
  await expect(result.locator(".pt-histogram")).toBeVisible();
  await button(page, "回放本轮").click();
  await expect(page.locator(".pt-run-badge")).toContainText("回放");
  await advance(page, 3000);
  await page.keyboard.press("a");
  await mouseAt(page, 0);
  await advance(page, 3000);
  await results(page);
  await expect(result).toContainText("回放结算");
  await button(page, "判定记录").click();
  expect(await result.locator(".pt-record-list tbody tr").allTextContents()).toEqual(grades);
  await button(page, "返回编辑器").click();
  await expect(editor(page)).toBeVisible();
  expect(await editorState(page)).toEqual(before);
});

test("pauses on blur, re-arms during resume, retries without stuck keys and protects unsaved editor history", async ({ page }) => {
  await fixture(page);
  const bpm = page.locator(".inspector-panel .field-row").filter({ hasText: "基础 BPM" }).locator("input");
  await bpm.fill("128.125");
  await bpm.blur();
  await button(page, "下一个对象").click();
  await page.getByText("Tap", { exact: true }).first().click();
  await page.keyboard.press("F10");
  await expect(page.locator(".app-shell")).toHaveAttribute("data-workspace-mode", "focus");
  const before = await editorState(page);
  expect(before.dirty).toBe(true);
  expect(before.past.length).toBeGreaterThan(0);
  const downloads: string[] = [];
  page.on("download", (d) => downloads.push(d.suggestedFilename()));
  await page.keyboard.press("F9");
  await expect(page.locator(".pt-field")).toHaveAttribute("data-scene-ready", "true");
  await page.keyboard.press("Enter");
  await expect(page.locator(".pt-shell")).toHaveAttribute("data-phase", "countdown");
  await advance(page, 2825);
  await page.keyboard.down("s");
  await advance(page, 30);
  await expect(page.locator(".pt-field")).toHaveAttribute("data-holds", "1");
  for (const key of ["Control+s", "Control+z", "Control+y", "Delete", "F10"]) await page.keyboard.press(key);
  await page.mouse.click(430, 405);
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(page.getByRole("dialog")).toContainText("窗口失去焦点");
  await page.keyboard.up("s");
  const judged = await page.locator(".pt-hud").getAttribute("data-judged");
  await advance(page, 7000);
  await expect(page.locator(".pt-hud")).toHaveAttribute("data-judged", judged!);
  await button(page, "继续试玩").click();
  await expect(page.locator(".pt-shell")).toHaveAttribute("data-phase", "resuming");
  await advance(page, 1100);
  await page.keyboard.down("d");
  await advance(page, 1000);
  await expect(page.locator(".pt-field")).toHaveAttribute("data-lanes", "8");
  await expect(page.locator(".pt-field")).toHaveAttribute("data-holds", "1");
  for (let i = 0; i < 3; i++) await page.keyboard.press("F9");
  await expect(page.locator(".pt-shell")).toHaveAttribute("data-phase", "countdown");
  await advance(page, 400);
  await expect(page.locator(".pt-field")).toHaveAttribute("data-lanes", "0");
  await expect(page.locator(".pt-hud")).toHaveAttribute("data-judged", "0");
  await page.keyboard.up("d");
  await page.keyboard.press("Escape");
  await button(page, "返回编辑器").click();
  await expect(editor(page)).toHaveAttribute("data-scene-ready", "true");
  await expect(page.locator(".app-shell")).toHaveAttribute("data-workspace-mode", "focus");
  expect(await editorState(page)).toEqual(before);
  expect(downloads).toEqual([]);
  await page.keyboard.press("F10");
  await page.keyboard.press("Control+z");
  expect((await editorState(page)).past.length).toBe(before.past.length - 1);
  await page.keyboard.press("Control+y");
  expect((await editorState(page)).bundle).toEqual(before.bundle);
});

test("jumps to the actual failed segment, practices it, edits, undoes and saves a portable project with no play data", async ({ page }) => {
  await fixture(page);
  const before = await editorState(page);
  await openSetup(page);
  await launch(page);
  await mouseAt(page, 0);
  await advance(page, 5600);
  const result = await results(page);
  await result.locator(".pt-distribution button[data-grade=break]").click();
  await expect(page.getByLabel("判定筛选")).toHaveValue("break");
  await page.getByLabel("音符筛选").selectOption("sky");
  await button(page, "查看 00:01.550").click();
  await expect(result.locator(".pt-detail")).toContainText("00:01.300 — 00:02.200");
  await expect(result.locator(".pt-sample")).toContainText("安全");
  await page.locator(".pt-trace-probe").hover({ position: { x: 1, y: 1 } });
  await expect(result.locator(".pt-sample")).toContainText("00:01.300000");
  await button(page, "练习附近").click();
  await expect(page.locator(".pt-run-badge")).toContainText("失误附近");
  await button(page, "本轮后停止").click();
  await mouseAt(page, 0);
  await advance(page, 5700);
  await practiceLog(page);
  await page.getByLabel("音符筛选").selectOption("sky");
  await button(page, "定位 00:01.550").click();
  await expect(editor(page)).toHaveAttribute("data-scene-ready", "true");
  const jump = await editorState(page);
  const area = jump.bundle!.charts.forbidden!.notes.find((n) => n.type === "field" &&
    n.segments.some((s) => s.startUs === 1300000));
  const part = area?.type === "field" ? area.segments.find((s) => s.startUs === 1300000) : undefined;
  expect(part).toBeDefined();
  expect(jump.bundle).toEqual(before.bundle);
  expect(jump.past).toEqual(before.past);
  expect(jump.position).toBe(1550000);
  expect(jump.selectedIds).toEqual([area!.id]);
  expect(jump.skyAreaSegmentScopeId).toBe(area!.id);
  expect(jump.activeSkyAreaSegmentId).toBe(part!.id);
  await openSetup(page);
  await button(page, "选区").click();
  await expect(page.locator(".pt-range")).toContainText("00:01.300 — 00:02.200");
  await page.keyboard.press("Escape");
  await expect(editor(page)).toBeVisible();
  await page.keyboard.press("Delete");
  expect((await editorState(page)).past.length).toBeGreaterThan(jump.past.length);
  await button(page, "撤销").click();
  expect((await editorState(page)).bundle).toEqual(jump.bundle);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: /^保存/ }).click();
  const file = await (await download).path();
  const text = await readFile(file!, "utf8");
  expect(text).not.toMatch(/playtest|recording|bindings|inputOffsetUs/i);
  expect(JSON.parse(text).charts.forbidden).toContain("skyarea(1300");
  await page.locator('input[accept=".json,.ifproj.json"]').setInputFiles(file!);
  // The project just saved is already clean. Wait for asynchronous file parsing
  // and the new editing session, not the old editor's dirty flag alone.
  await expect.poll(async () => (await editorState(page)).bundle?.charts.forbidden?.chartId)
    .not.toBe(jump.bundle!.charts.forbidden!.chartId);
  await expect.poll(async () => (await editorState(page)).dirty).toBe(false);
  const reopened = await editorState(page);
  expect(reopened.bundle?.charts.forbidden?.notes).toHaveLength(jump.bundle!.charts.forbidden!.notes.length);
  expect(reopened.past).toHaveLength(0);
  await openSetup(page);
  await page.keyboard.press("Escape");
  await expect(editor(page)).toBeVisible();
  expect(await editorState(page)).toEqual(reopened);
});

test("starts from cursor, time selection or loop, cuts sustains and clears each practice round", async ({ page }) => {
  await fixture(page);
  await page.evaluate(async (store) => {
    const { useEditorStore } = await import(store) as typeof import("../src/store/editorStore");
    const state = useEditorStore.getState();
    state.applyTimeRangeSelection(970000, 1900000);
    state.setLoopRange({ startUs: 950000, endUs: 1250000 });
    state.setLoopEnabled(true);
    state.setTimelineView({ startUs: 375000, endUs: 4750000 });
  }, storePath);
  await page.getByLabel("当前时间", { exact: true }).fill("1.220");
  await page.keyboard.press("Enter");
  await advance(page, 0);
  const before = await editorState(page);
  await openSetup(page);
  await button(page, "编辑光标").click();
  await expect(page.locator(".pt-field")).toHaveAttribute("data-preview-us", "1220000");
  await expect(page.locator(".pt-range")).toContainText("00:01.220");
  await button(page, "选区").click();
  await expect(page.locator(".pt-range")).toContainText("00:00.970 — 00:01.900");
  await button(page, "循环区间").click();
  await expect(page.getByLabel("循环练习")).toBeChecked();
  await expect(page.locator(".pt-range")).toContainText("00:00.950 — 00:01.250");
  await page.getByLabel("试玩播放倍率").press("Home");
  await page.getByLabel("试玩谱面流速").press("End");
  await launch(page);
  await advance(page, 1900);
  await page.keyboard.down("s");
  await advance(page, 725);
  await expect(page.locator(".pt-field")).toHaveAttribute("data-holds", "1");
  await page.keyboard.press("f");
  await advance(page, 1000);
  await expect(page.locator(".pt-run-badge")).toContainText("第 2 轮");
  await expect(page.locator(".pt-count")).toContainText("上轮 100.00%");
  await expect(page.locator(".pt-field")).toHaveAttribute("data-lanes", "0");
  await expect(page.locator(".pt-hud")).toHaveAttribute("data-judged", "0");
  await page.keyboard.up("s");
  await button(page, "本轮后停止").click();
  await advance(page, 4000);
  const result = await practiceLog(page);
  await expect(result).toContainText("0.25× · 流速 10.0");
  await expect(result).toContainText("第 2 轮");
  await page.getByLabel("判定筛选").selectOption("all");
  await expect(result.locator("tbody tr")).toHaveCount(3);
  await expect(result.locator("tbody")).not.toContainText("00:01.250");
  await expect(result.locator("tbody")).toContainText("00:01.050");
  await button(page, "轮次与设备").click();
  await expect(result.locator(".pt-rounds")).toContainText("共 2 轮");
  await expect(result.locator(".pt-rounds tbody tr").last()).toContainText("100.00%");
  await button(page, "重新练习").click();
  await advance(page, 4200);
  await page.keyboard.press("Escape");
  await button(page, "查看已完成的 3 轮").click();
  await practiceLog(page);
  await button(page, "从头重试").click();
  await expect(page.locator(".pt-run-badge")).toContainText("从头");
  await page.keyboard.press("Escape");
  await button(page, "返回编辑器").click();
  await expect(editor(page)).toHaveAttribute("data-scene-ready", "true");
  expect(await editorState(page)).toEqual(before);
});

test("labels both partial assists, excludes them from timing stats and resets on project/difficulty changes", async ({ page }) => {
  await fixture(page, "chart(120,4)\ntap(500,1,1)\nflick(800,16,32,8,4)");
  for (const label of ["SKY 手动", "地面手动", "自动演示"]) {
    await openSetup(page);
    await page.getByRole("button", { name: new RegExp("^" + label) }).click();
    await launch(page);
    await expect(page.locator(".pt-run-badge")).toHaveAttribute("data-assisted", "true");
    await advance(page, 3400);
    const result = await results(page);
    await expect(result.locator(".pt-caption")).toContainText(label);
    await button(page, "判定记录").click();
    await page.getByLabel("判定筛选").selectOption("all");
    const rows = result.locator(".pt-record-list tbody tr");
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toContainText(label === "地面手动" ? "BREAK" : "AUTO");
    await expect(rows.last()).toContainText(label === "SKY 手动" ? "BREAK" : "AUTO");
    await button(page, "时间分析").click();
    await expect(result.locator(".pt-analysis-head")).toContainText("0 次");
    await button(page, "返回编辑器").click();
    await expect(editor(page)).toBeVisible();
  }
  await button(page, "＋ 添加难度").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox").selectOption("ultimate");
  await dialog.getByRole("button", { name: "添加难度", exact: true }).click();
  await openSetup(page);
  await expect(page.locator(".pt-difficulty")).toContainText("ULTIMATE");
  await launch(page);
  await advance(page, 2600);
  await expect(await results(page)).toContainText("区间内无计分点");
  await button(page, "返回编辑器").click();
  page.once("dialog", (d) => d.accept());
  await page.locator('input[accept=".json,.ifproj.json"]').setInputFiles({
    name: "replacement.ifproj.json", mimeType: "application/json", buffer: portableProject("Other study", "lost.ogg"),
  });
  await expect(page.locator(".project-title")).toHaveText("Other study");
  await openSetup(page);
  await expect(page.locator(".pt-note")).toContainText("工程音频缺失");
  await expect(page.locator(".pt-difficulty")).toContainText("MINIMAL");
  await launch(page);
  await advance(page, 2600);
  await expect(await results(page)).toContainText("Other study");
  await page.keyboard.press("Escape");
  await expect(editor(page)).toBeVisible();
  expect((await editorState(page)).dirty).toBe(false);
});

test("customizes a physical alternate, rejects duplicate codes, calibrates, persists settings and restores defaults", async ({ page }) => {
  await controlledClock(page);
  await imports(page, "chart(120,4)\ntap(500,1,1)", undefined, canvas);
  await openSetup(page);
  await button(page, "试玩设置").click();
  await button(page, "第 2 轨备用键").click();
  await page.keyboard.press("s");
  await expect(page.locator(".pt-settings p[role=status]")).toContainText("已分配");
  await page.keyboard.press("z");
  await expect(button(page, "第 2 轨备用键")).toHaveText("Z");
  await button(page, "绝对位置 · 跟随指针").click();
  await button(page, "偏移与校准").click();
  const offset = page.getByRole("dialog").getByLabel("音频偏移毫秒");
  await offset.fill("-15");
  await page.getByLabel("画面提前").fill("12.5");
  await expect(page.getByRole("dialog").getByLabel("音频偏移滑块")).toHaveValue("-15");
  await button(page, "开始校准").click();
  await expect(button(page, "停止")).toBeVisible();
  await advance(page, 0);
  await advance(page, 620);
  for (let i = 0; i < 16; i++) {
    if (i) await advance(page, i === 5 ? 600 : i === 6 ? 400 : 500);
    await page.keyboard.press("Space");
  }
  await advance(page, 550);
  await expect(page.locator(".pt-cal-result")).toContainText("有效 15 · 排除 1");
  await button(page, "用于音频").click();
  await expect(offset).toHaveValue("20");
  await expect(page.getByLabel("输入补偿")).toHaveValue("0");
  await button(page, "用于判定").click();
  await expect(offset).toHaveValue("0");
  await expect(page.getByLabel("输入补偿")).toHaveValue("20");
  await offset.fill("-15");
  await button(page, "画面与判定").click();
  await button(page, "精简").click();
  await page.getByLabel("减少动态效果").check();
  await button(page, "保存设置").click();
  const saved = () => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "null"), PLAYTEST_STORAGE_KEY);
  await expect.poll(saved).toMatchObject({
    inputOffsetUs: 20000, audioOffsetUs: -15000, visualOffsetUs: 12500, reducedMotion: true, hud: "compact",
  });
  // Reload from the repository, rather than relying on a still-mounted component.
  await imports(page, "chart(120,4)\ntap(500,1,1)", "Device study", canvas);
  await openSetup(page);
  await launch(page);
  await expect(page.locator(".pt-hud")).toHaveAttribute("data-hud", "compact");
  await advance(page, 2545);
  await page.keyboard.press("z");
  await advance(page, 350);
  await expect(await results(page)).toContainText("100,000,001");
  await button(page, "判定记录").click();
  await expect(page.locator(".pt-detail")).toContainText("0.000 ms");
  await button(page, "重新准备").click();
  await button(page, "试玩设置").click();
  await button(page, "恢复默认").click();
  await button(page, "保存设置").click();
  await expect.poll(saved).toMatchObject({ inputOffsetUs: 0, pointerMode: "relative", hud: "full" });
});

test("runs a real output clock and decoded silence, releases pointer capture, restores preview and handles denial", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.stack ?? e.message));
  await seedPreferences(page, { pointerMode: "relative", prerollUs: 0 });
  await imports(page, "chart(120,4)\ntap(550,1,1)\nflick(1300,16,32,12,4)", undefined, canvas);
  await page.locator('input[type=file][accept*="audio"]').setInputFiles({
    name: "silence.wav", mimeType: "audio/wav", buffer: silentWav(1.8),
  });
  await expect(page.getByRole("button", { name: /silence\.wav/ })).toBeVisible();
  await openSetup(page);
  await expect(page.locator(".pt-note")).toHaveCount(0);
  await launch(page);
  await expect.poll(() => page.evaluate(() => document.pointerLockElement?.className)).toBe("pt-field");
  await page.mouse.move(920, 370);
  await expect(page.locator(".pt-field")).not.toHaveAttribute("data-cursor", "0.50000");
  await page.mouse.move(770, 370, { steps: 4 });
  await page.evaluate(() => document.exitPointerLock());
  await expect(page.getByRole("dialog")).toContainText("鼠标已释放");
  await button(page, "继续试玩").click();
  const result = await results(page);
  await expect(result.locator(".pt-distribution button[data-grade=break] b")).toHaveText("2");
  await expect.poll(() => page.evaluate(() => document.pointerLockElement)).toBeNull();
  await button(page, "轮次与设备").click();
  await expect(result.locator(".pt-rounds")).toContainText(/时钟 (output|latency|context)/);
  await button(page, "返回编辑器").click();
  await page.locator(".play-button").click();
  await expect(page.locator(".play-button")).toHaveText("Ⅱ");
  await expect.poll(async () => (await editorState(page)).position).toBeGreaterThan(30000);
  await openSetup(page);
  expect((await editorState(page)).playing).toBe(false);
  await page.evaluate(() => {
    HTMLElement.prototype.requestPointerLock = () => Promise.reject(new Error("user denied"));
  });
  await launch(page);
  await expect(page.locator(".pt-lock-hint")).toBeVisible();
  await expect(await results(page)).toContainText("00:01.800");
  expect(errors).toEqual([]);
});

test("applies release device settings and mirrors a full-screen session without editing the song", async ({ page }) => {
  await fixture(page, "chart(120,4)\ntap(500,1,1)\ntap(4250,1,2)");
  const before = await editorState(page);
  await openSetup(page);
  const offset = page.getByLabel("音频偏移毫秒");
  await offset.fill("99");
  await expect(page.getByText(/命中音和持续音已静音/)).toHaveCount(0);
  await button(page, "音频偏移增加 1 毫秒").click();
  await expect(page.getByText(/命中音和持续音已静音/)).toBeVisible();
  await offset.fill("-100");
  await button(page, "试玩设置").click();
  await button(page, "音量与节拍器").click();
  await expect(page.getByRole("dialog")).toContainText("偏移达到 ±100 ms，命中音和持续音已静音。");
  await page.getByLabel("总音量").fill("0.31");
  await page.getByLabel("Tap音量").fill("0.45");
  await page.getByLabel("Field音量").fill("0.15");
  await button(page, "画面与判定").click();
  await page.getByLabel("镜像练习").check();
  await page.getByLabel("显示 EXACT 的 Early / Late").check();
  await button(page, "中央").click();
  await button(page, "仅开场").click();
  await button(page, "保存设置").click();
  await offset.fill("0");
  await expect.poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "null"),
    PLAYTEST_STORAGE_KEY)).toMatchObject({
    version: 4, unadjustedMovement: true, masterVolume: .31, tapVolume: .45, skyVolume: .15, mirror: true, audioOffsetUs: 0,
    earlyLatePosition: "center", exactEarlyLate: true, keyHints: "start",
  });
  await page.getByRole("button", { name: /全屏试玩/ }).click();
  const fullscreen = () => page.evaluate(() => Boolean(document.fullscreenElement));
  await expect.poll(fullscreen).toBe(true);
  await page.keyboard.press("F11");
  await expect.poll(fullscreen).toBe(false);
  await page.keyboard.press("F11");
  await expect.poll(fullscreen).toBe(true);
  await launch(page);
  await expect(page.locator(".pt-run-badge")).toContainText("镜像");
  await advance(page, 2560);
  await page.keyboard.press("f"); // physical right lane, 35 ms late
  await advance(page, 15);
  await expect(page.locator(".pt-delta")).toContainText("LATE");
  await expect(page.locator(".pt-delta")).toHaveAttribute("data-position", "center");
  const hint = page.locator(".pt-key-hints kbd").first();
  await expect(hint).toBeVisible();
  await advance(page, 3700);
  await expect(hint).toBeHidden();
  await page.keyboard.press("d");
  await advance(page, 500);
  const result = await results(page);
  await expect(result.locator(".pt-final-score")).toContainText("100,000,001");
  await expect(result.getByRole("meter")).toHaveAttribute("aria-valuenow", "15");
  await result.locator(".pt-distribution button[data-grade=exact]").click();
  await expect(result.locator(".pt-detail")).toContainText("KeyF");
  await button(page, "返回编辑器").click();
  await expect(editor(page)).toHaveAttribute("data-scene-ready", "true");
  await expect.poll(fullscreen).toBe(false);
  expect(await editorState(page)).toEqual(before);
});

test("probes Field late entry and the difference between a Flick sample and an upgraded grade", async ({ page }) => {
  await fixture(page, [
    "chart(600,4)", "skyarea(300,8,32,6,8,32,6,0,0,300,0)", "flick(1000,16,32,12,4)",
  ].join("\n"));
  await openSetup(page);
  await launch(page);
  await advance(page, 2450);
  await mouseAt(page, .25); // enter 25 ms after the first 100 ms sample
  await advance(page, 480);
  await mouseAt(page, .66);
  await advance(page, 510);
  await results(page);
  await button(page, "判定记录").click();
  await page.getByLabel("判定筛选").selectOption("all");
  await expect(page.locator(".pt-detail")).toContainText("空域晚接 +25.000 ms");
  await button(page, "判档 +25.0 ms").click();
  await expect(page.locator(".pt-sample")).toContainText("00:00.425000");
  await page.getByLabel("音符筛选").selectOption("flick");
  await button(page, "划动 -95.0 ms").click();
  await expect(page.locator(".pt-sample")).toContainText("00:00.905000");
  await button(page, "判档 -50.0 ms").click();
  await expect(page.locator(".pt-sample")).toContainText("00:00.950000");
  await button(page, "目标时刻").click();
  await expect(page.locator(".pt-sample")).toContainText("00:01.000000");
});

test("waits for a pending audio replacement, debounces F9, and pauses when a project alert arrives", async ({ page }) => {
  await fixture(page, "chart(120,4)\ntap(500,1,1)\ntap(1250,1,1)");
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = async function () {
      if (this.name === "wait.wav") await new Promise<void>((resolve) =>
        window.addEventListener("finish-audio-read", () => resolve(), { once: true }));
      return read.call(this);
    };
  });
  await page.locator('input[type=file][accept*="audio"]').setInputFiles({
    name: "wait.wav", mimeType: "audio/wav", buffer: silentWav(2.2),
  });
  await page.keyboard.press("F9");
  await page.keyboard.press("F9");
  await expect(page.locator(".pt-shell")).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event("finish-audio-read")));
  await expect(page.locator(".pt-field")).toHaveAttribute("data-scene-ready", "true");
  await expect(page.locator(".pt-note")).toHaveCount(0);
  const loaded = await editorState(page);
  expect(loaded.bundle?.manifest.assets.audio).toBe("wait.wav");
  await launch(page);
  await advance(page, 2525);
  await page.keyboard.down("a");
  await page.evaluate(async (store) => {
    const { useEditorStore } = await import(store) as typeof import("../src/store/editorStore");
    useEditorStore.getState().showAlert("工程提示测试", "异步消息");
  }, storePath);
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await expect(page.locator(".pt-shell")).toHaveAttribute("data-phase", "paused");
  await page.keyboard.up("a");
  await advance(page, 5000);
  await button(page, "知道了").click();
  await expect(page.getByRole("dialog")).toContainText("工程提示，试玩已暂停");
  await button(page, "继续试玩").click();
  await advance(page, 2775);
  await page.keyboard.press("a");
  await advance(page, 1500);
  await expect(await results(page)).toContainText("100,000,002");
  await button(page, "返回编辑器").click();
  await expect(editor(page)).toHaveAttribute("data-scene-ready", "true");
  expect(await editorState(page)).toEqual(loaded);
});
