import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import {
  createPerspectiveLayout,
  depthAtY,
  groundBoundaryPoint,
  groundLaneCoordinatePoint,
  groundLaneTimePoint,
  groundTimePoint,
  projectTrackPoint,
  skyPoint,
} from "../src/core/perspective";
import { parseRationalInput, rationalToNumber } from "../src/core/rational";
import { DEFAULT_TRACK_SPEED, TRACK_VISUAL_LENGTH_US } from "../src/core/visualTiming";
import { waitForSceneReady } from "./helpers/scene-ready";

function rationalInputNumber(value: string): number {
  return rationalToNumber(parseRationalInput(value));
}

function expectHorizontalGridValue(value: string, denominator: number): void {
  const scaled = rationalInputNumber(value) * denominator;
  expect(Math.abs(scaled - Math.round(scaled))).toBeLessThan(1e-8);
}

function silentWav(durationSeconds = 1, sampleRate = 8_000): Buffer {
  const sampleCount = Math.round(durationSeconds * sampleRate);
  const dataSize = sampleCount * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVEfmt ", 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataSize, 40);
  return buffer;
}

function pulsedWav(durationSeconds = 1, sampleRate = 8_000): Buffer {
  const buffer = silentWav(durationSeconds, sampleRate);
  for (const centerSeconds of [0.25, 0.75]) {
    const center = Math.round(centerSeconds * sampleRate);
    for (let offset = -40; offset <= 40; offset += 1) {
      const sample = center + offset;
      if (sample < 0 || sample >= Math.round(durationSeconds * sampleRate)) continue;
      const envelope = 1 - Math.abs(offset) / 41;
      const value = Math.round(Math.sin(offset * 0.7) * envelope * 28_000);
      buffer.writeInt16LE(value, 44 + sample * 2);
    }
  }
  return buffer;
}

const mergeableSkyAreaChart = [
  "chart(120,4)",
  "skyarea(0,30,100,20,30,100,20,0,0,500,1)",
  "skyarea(501,50,100,20,50,100,20,0,0,500,2)",
].join("\n");

const highBpmSkyAreaChart = [
  "chart(300,4)",
  "skyarea(0,30,100,20,30,100,20,0,0,500,1)",
  "skyarea(501,50,100,20,50,100,20,0,0,500,2)",
  "skyarea(1003,70,100,20,70,100,20,0,0,500,3)",
].join("\n");

const TAURI_CSP = "default-src 'self' customprotocol: asset:; connect-src 'self' ipc: http://ipc.localhost; img-src 'self' asset: http://asset.localhost blob: data:; media-src 'self' asset: http://asset.localhost blob:; style-src 'self' 'unsafe-inline'; script-src 'self'";

async function installTauriCsp(page: Page): Promise<void> {
  await page.evaluate((content) => {
    const policy = document.createElement("meta");
    policy.httpEquiv = "Content-Security-Policy";
    policy.content = content;
    document.head.appendChild(policy);
  }, TAURI_CSP);
}

function sampleLikeNativeChart(): string {
  const taps = Array.from({ length: 549 }, (_, index) => (
    `tap(${2_047 + index * 100},1,${index % 6})`
  ));
  const tempoEvents = Array.from({ length: 11 }, (_, index) => (
    `bpm(${4_090 + index * 1_000},${235 + index},4)`
  ));
  return [
    "chart(235,4)",
    "skyarea(5,8,16,4,8,16,4,0,0,1021,0)",
    "skyarea(1026,8,16,4,8,16,4,0,0,1021,0)",
    ...tempoEvents,
    ...taps,
  ].join("\n");
}

function portableProject(title: string, audio?: string): Buffer {
  return Buffer.from(JSON.stringify({
    schemaVersion: 2,
    format: "infalsus-portable-v2",
    manifest: {
      schemaVersion: 2,
      projectId: "portable-project",
      metadata: {
        title,
        artist: "",
        charter: "",
        illustrator: "",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      assets: audio ? { audio } : {},
      charts: [{ difficulty: "minimal", chartFile: "minimal.spc", level: "" }],
    },
    charts: { minimal: "chart(170.00,4)\n" },
  }), "utf8");
}

test("creates and edits a chart entirely in the perspective editor", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "In Falsus Chart Studio" })).toBeVisible();
  await page.getByRole("button", { name: "新建工程" }).click();
  let dialog = page.getByRole("dialog");
  await dialog.getByLabel("工程名").fill("Perspective Editor Test");
  await dialog.getByRole("combobox").selectOption("ultimate");
  await dialog.getByLabel("定数").fill("10+");
  await dialog.getByRole("button", { name: "创建工程" }).click();
  await expect(page.getByRole("tab", { name: "ULTIMATE" })).toHaveClass(/active/);
  await expect(page.locator(".inspector-panel .field-row").filter({ hasText: "定数" }).locator("input"))
    .toHaveValue("10+");
  await page.locator(".inspector-panel .field-row").filter({ hasText: "基础 BPM" }).locator("input")
    .fill("120");

  const viewport = page.getByTestId("perspective-editor");
  await expect(viewport).toBeVisible();
  await expect(viewport.locator("canvas")).toBeVisible();
  await expect(viewport).toHaveAttribute("data-renderer", /^(webgl|canvas)$/);
  await expect(page.getByTestId("chart-viewport")).toHaveCount(0);
  await page.getByLabel("吸附").uncheck();
  const box = await viewport.boundingBox();
  expect(box).not.toBeNull();
  const width = box?.width ?? 800;
  const height = box?.height ?? 500;

  const layout = createPerspectiveLayout(width, height);
  const placementPoints = [
    ["Tap", groundLaneCoordinatePoint(layout, 2.4, 0.08)],
    ["Hold", groundLaneCoordinatePoint(layout, 4.5, 0.14)],
    ["左 Flick", skyPoint(layout, 0.3, 0.04)],
    ["右 Flick", skyPoint(layout, 0.75, 0.02)],
    ["SkyArea", skyPoint(layout, 0.5, 0.4)],
  ] as const;
  const placements = placementPoints.map(([tool, point]) => [tool, point.x, point.y] as const);
  for (const [index, [tool, x, y]] of placements.entries()) {
    await page.getByText(tool, { exact: true }).click();
    await viewport.click({ position: { x, y } });
    await expect(page.getByText(`音符 ${index + 1}`, { exact: true })).toBeVisible();
    if (tool === "Hold") {
      const beats = page.locator(".inspector-panel .field-row").filter({ hasText: "持续拍数" }).locator("input");
      const milliseconds = page.locator(".inspector-panel .field-row").filter({ hasText: "持续时间 (ms)" }).locator("input");
      await expect(beats).toHaveValue("1");
      await expect(milliseconds).toHaveValue("500");
      await beats.fill("2");
      await beats.press("Tab");
      await expect(milliseconds).toHaveValue("1000");
    }
    if (tool === "Tap") {
      await expect(viewport).toHaveAttribute("data-active-ground-width-handles", "2");
      const groundStart = page.locator(".inspector-panel .field-row")
        .filter({ hasText: "\u8d77\u59cb\u8f68\u9053" }).locator("input");
      const groundSpan = page.locator(".inspector-panel .field-row")
        .filter({ hasText: "\u8de8\u5ea6" }).locator("input");
      await expect(groundStart).toHaveValue("2");
      await expect(groundSpan).toHaveValue("1");
      const tapDepth = 0.08;
      const rightHandle = groundLaneCoordinatePoint(layout, 3, tapDepth);
      await viewport.hover({ position: rightHandle });
      await expect.poll(async () => viewport.locator("canvas").evaluate((canvas) => getComputedStyle(canvas).cursor))
        .toBe("ew-resize");
      await page.mouse.down();
      const widerRight = groundLaneCoordinatePoint(layout, 4, tapDepth);
      await page.mouse.move(box!.x + widerRight.x, box!.y + widerRight.y);
      await expect(groundSpan).toHaveValue("2");
      await page.mouse.move(box!.x + rightHandle.x, box!.y + rightHandle.y);
      await expect(groundSpan).toHaveValue("1");
      await page.mouse.up();
      await expect(groundSpan).toHaveValue("1");

      await viewport.hover({ position: rightHandle });
      await page.mouse.down();
      await page.mouse.move(box!.x + widerRight.x, box!.y + widerRight.y);
      await page.mouse.up();
      await expect(groundStart).toHaveValue("2");
      await expect(groundSpan).toHaveValue("2");

      const leftHandle = groundLaneCoordinatePoint(layout, 2, tapDepth);
      await viewport.hover({ position: leftHandle });
      await page.mouse.down();
      const widerLeft = groundLaneCoordinatePoint(layout, 1, tapDepth);
      await page.mouse.move(box!.x + widerLeft.x, box!.y + widerLeft.y);
      await page.mouse.up();
      await expect(groundStart).toHaveValue("1");
      await expect(groundSpan).toHaveValue("3");
      await page.getByRole("button", { name: "\u64a4\u9500", exact: true }).click();
      await page.getByText("选择", { exact: true }).click();
      await viewport.click({ position: groundLaneCoordinatePoint(layout, 2.5, tapDepth) });
      await expect(groundStart).toHaveValue("2");
      await expect(groundSpan).toHaveValue("2");
      await page.getByRole("button", { name: "\u64a4\u9500", exact: true }).click();
      await page.getByText("选择", { exact: true }).click();
      await viewport.click({ position: groundLaneCoordinatePoint(layout, 2.5, tapDepth) });
      await expect(groundStart).toHaveValue("2");
      await expect(groundSpan).toHaveValue("1");
    }
    if (tool === "SkyArea") {
      await expect(page.locator(".inspector-panel .field-row").filter({ hasText: "持续拍数" }).locator("input"))
        .toHaveValue("1");
      await expect(page.locator(".inspector-panel .field-row").filter({ hasText: "持续时间 (ms)" }).locator("input"))
        .toHaveValue("500");
    }
  }

  await expect(page.getByText("SKYAREA", { exact: true })).toBeVisible();
  await page.getByTitle("从当前末端连续追加").click();
  await expect(page.getByText("2 / 2 段", { exact: true })).toBeVisible();
  const durationBeats = page.locator(".inspector-panel .field-row").filter({ hasText: "持续拍数" }).locator("input");
  const durationMilliseconds = page.locator(".inspector-panel .field-row").filter({ hasText: "持续时间 (ms)" }).locator("input");
  await expect(durationBeats).toHaveValue("1");
  await expect(durationMilliseconds).toHaveValue("500");
  await page.locator(".inspector-panel .field-row").filter({ hasText: "起点中心" }).locator("input").fill("0.75");
  await page.locator(".inspector-panel .field-row").filter({ hasText: "起点宽度" }).locator("input").fill("0.1");
  await page.getByRole("button", { name: "编辑第 1 段", exact: true }).click();
  await expect(page.locator(".inspector-panel .field-row").filter({ hasText: "终点中心" }).locator("input"))
    .toHaveValue("1/2");
  await expect(page.locator(".inspector-panel .field-row").filter({ hasText: "终点宽度" }).locator("input"))
    .toHaveValue("1/4");
  const skyAreaStartMs = Number(await page.locator(".inspector-panel .field-row")
    .filter({ hasText: "整链开始 (ms)" }).locator("input").inputValue());
  await durationBeats.fill("11/4");
  await durationBeats.press("Tab");
  await expect(durationBeats).toHaveValue("11/4");
  await expect(durationMilliseconds).toHaveValue("1375");
  await page.getByRole("button", { name: "编辑第 2 段", exact: true }).click();
  await expect(page.locator(".inspector-panel .field-row").filter({ hasText: "分段开始 (ms)" }).locator("input"))
    .toBeDisabled();
  await expect(page.locator(".inspector-panel .field-row").filter({ hasText: "分段开始 (ms)" }).locator("input"))
    .toHaveValue(String(skyAreaStartMs + 1_375));
  await expect(durationBeats).toHaveValue("1");
  await expect(durationMilliseconds).toHaveValue("500");
  await page.screenshot({ path: "test-results/skyarea-duration-smoke.png", fullPage: true });

  const skyAreaDepth = depthAtY(layout, "sky", placements[4][2]) ?? 0;
  const skyAreaStartSeconds = skyAreaDepth * 3.333333334 / 2;
  const timeInput = page.locator(".time-field input");
  await timeInput.fill((skyAreaStartSeconds + 1.5).toFixed(3));
  await timeInput.press("Enter");
  await expect(viewport).toHaveAttribute("data-visible-skyarea-segments", "1");

  await timeInput.fill("0");
  await timeInput.press("Enter");
  await page.getByText("Tap", { exact: true }).click();
  await viewport.click({ position: { x: placements[0][1], y: placements[0][2] } });
  await expect(page.getByText("音符 5", { exact: true })).toBeVisible();
  await expect(page.getByText("TAP", { exact: true })).toBeVisible();

  const leftSide = groundLaneCoordinatePoint(layout, 0.5, 0.42);
  const rightSide = groundLaneCoordinatePoint(layout, 5.5, 0.42);
  await viewport.click({ position: leftSide });
  await expect(page.getByText("音符 6", { exact: true })).toBeVisible();
  await expect(viewport).toHaveAttribute("data-active-ground-width-handles", "0");
  await expect(page.locator(".inspector-panel .field-row").filter({ hasText: "起始轨道" }).locator("input"))
    .toHaveValue("0");
  await viewport.click({ position: rightSide });
  await expect(page.getByText("音符 7", { exact: true })).toBeVisible();
  await expect(page.locator(".inspector-panel .field-row").filter({ hasText: "起始轨道" }).locator("input"))
    .toHaveValue("5");

  const initialVisibleEnd = Number(await viewport.getAttribute("data-visible-end-us"));
  const speed = page.locator(".secondary-controls label").filter({ hasText: "谱面流速" }).locator('input[type="range"]');
  await speed.fill("4");
  await expect(speed).toHaveValue("4");
  await expect.poll(async () => Number(await viewport.getAttribute("data-visible-end-us")))
    .toBeLessThan(initialVisibleEnd);

  await page.getByText("流速", { exact: true }).click();
  await viewport.click({ position: groundTimePoint(layout, 0.5) });
  await expect(page.getByText("事件 1", { exact: true })).toBeVisible();
  const multiplier = page.locator(".inspector-panel .field-row").filter({ hasText: "流速倍率" }).locator("input");
  await multiplier.fill("0");
  await multiplier.press("Tab");
  await expect(page.getByRole("alertdialog", { name: "无法设置流速倍率" })).toBeVisible();
  await page.getByRole("button", { name: "知道了" }).click();
  await expect(multiplier).toHaveValue("1");
  await page.getByRole("button", { name: "＋ 添加难度" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox").selectOption("minimal");
  await dialog.getByRole("button", { name: "添加难度", exact: true }).click();
  await expect(page.getByText("音符 0", { exact: true })).toBeVisible();
  await expect(page.getByRole("tab", { name: "MINIMAL" })).toHaveClass(/active/);

  page.once("dialog", (confirmation) => confirmation.accept());
  await page.getByRole("button", { name: "移除当前" }).click();
  await expect(page.getByRole("tab", { name: "MINIMAL" })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "ULTIMATE" })).toHaveClass(/active/);
  await expect(page.getByText("音符 7", { exact: true })).toBeVisible();
  await expect(page.getByText("事件 1", { exact: true })).toBeVisible();

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: /^保存/ }).click();
  const download = await downloadPromise;
  const projectPath = await download.path();
  expect(projectPath).not.toBeNull();
  const portable = JSON.parse(await readFile(projectPath!, "utf8"));
  expect(portable).not.toHaveProperty("trackSpeed");
  expect(portable.manifest).not.toHaveProperty("trackSpeed");
  expect(portable.charts.ultimate).not.toHaveProperty("trackSpeed");
  await page.locator('input[type="file"][accept=".json,.ifproj.json"]').setInputFiles(projectPath!);
  await expect(page.getByRole("tab", { name: "ULTIMATE" })).toHaveClass(/active/);
  await expect(page.getByText("音符 7", { exact: true })).toBeVisible();
  await expect(page.locator(".inspector-panel .field-row").filter({ hasText: "定数" }).locator("input"))
    .toHaveValue("10+");
  await page.screenshot({ path: "test-results/editor-smoke.png", fullPage: true });
});

test("initializes the perspective preview under the Tauri CSP", async ({ page }) => {
  await page.goto("/");
  await installTauriCsp(page);
  await page.getByRole("button", { name: "新建工程" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("工程名").fill("Tauri CSP Preview Test");
  await dialog.getByRole("combobox").selectOption("forbidden");
  await dialog.getByRole("button", { name: "创建工程" }).click();

  const viewport = page.getByTestId("perspective-editor");
  await expect(viewport.locator("canvas")).toBeVisible();
  await expect(viewport).toHaveAttribute("data-renderer", /^(webgl|canvas)$/);
  await expect(viewport.getByRole("alert")).toHaveCount(0);
  const box = await viewport.boundingBox();
  expect(box).not.toBeNull();
  const layout = createPerspectiveLayout(box!.width, box!.height);
  await page.getByText("Tap", { exact: true }).click();
  await viewport.click({ position: groundLaneCoordinatePoint(layout, 2.5, 0.5) });
  await expect(page.getByText("音符 1", { exact: true })).toBeVisible();
});

test("merges selected near-contiguous SkyAreas from the Inspector", async ({ page }) => {
  await page.setViewportSize({ width: 1_440, height: 900 });
  await page.goto("/");
  await page.getByRole("button", { name: "导入原生谱面" }).click();
  await page.locator('input[type="file"][accept=".spc,.txt,text/plain"]').setInputFiles({
    name: "Mergeable SkyAreas.spc",
    mimeType: "text/plain",
    buffer: Buffer.from(mergeableSkyAreaChart, "utf8"),
  });

  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox").selectOption("forbidden");
  await dialog.getByRole("button", { name: "导入并创建工程" }).click();

  const viewport = page.getByTestId("perspective-editor");
  await expect(page.getByText("音符 2", { exact: true })).toBeVisible();
  await waitForSceneReady(viewport);
  const box = await viewport.boundingBox();
  expect(box).not.toBeNull();
  const layout = createPerspectiveLayout(box!.width, box!.height);

  await viewport.click({ position: skyPoint(layout, 0.3, 0.12) });
  await expect(page.getByText("SKYAREA", { exact: true })).toBeVisible();
  await waitForSceneReady(viewport);
  await page.keyboard.down("Control");
  await viewport.click({ position: skyPoint(layout, 0.5, 0.45) });
  await page.keyboard.up("Control");
  await expect(page.getByText("已选择 2 个对象", { exact: true })).toBeVisible();
  const mergeButton = page.getByRole("button", { name: "合并 SkyArea", exact: true });
  await expect(mergeButton).toBeEnabled();

  await mergeButton.click();
  await expect(page.getByText("音符 1", { exact: true })).toBeVisible();
  await expect(page.getByText("1 / 2 段", { exact: true })).toBeVisible();
  await expect(page.locator(".segment-tabs button")).toHaveCount(2);
  await expect(viewport).toHaveAttribute("data-visible-skyarea-segments", "2");

  const secondSegmentDepth = (501_000 * DEFAULT_TRACK_SPEED) / TRACK_VISUAL_LENGTH_US;
  await viewport.click({ position: skyPoint(layout, 0.5, secondSegmentDepth) });
  const segmentStart = page.locator(".inspector-panel .field-row")
    .filter({ hasText: "分段开始 (ms)" }).locator("input");
  const splitButton = page.getByRole("button", { name: "拆分 SkyArea", exact: true });
  await expect(page.locator(".segment-tabs button").nth(1)).toHaveClass(/active/);
  await expect(segmentStart).toHaveValue("501");
  await expect(splitButton).toBeEnabled();

  await page.locator(".segment-tabs button").nth(0).click();
  await expect(splitButton).toBeDisabled();
  await page.locator(".segment-tabs button").nth(1).click();
  await expect(splitButton).toBeEnabled();
  await splitButton.click();
  await expect(page.getByText("音符 2", { exact: true })).toBeVisible();
  await expect(page.getByText("1 / 1 段", { exact: true })).toBeVisible();
  await expect(page.locator(".segment-tabs button")).toHaveCount(1);
  await expect(page.locator(".inspector-panel .field-row").filter({ hasText: "整链开始 (ms)" }).locator("input"))
    .toHaveValue("501");

  await page.getByRole("button", { name: "撤销", exact: true }).click();
  await expect(page.getByText("音符 1", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "重做", exact: true }).click();
  await expect(page.getByText("音符 2", { exact: true })).toBeVisible();
});

test("uses the high-BPM SkyArea connection tolerance in the Inspector", async ({ page }) => {
  await page.setViewportSize({ width: 1_440, height: 900 });
  await page.goto("/");
  await page.getByRole("button", { name: "导入原生谱面" }).click();
  await page.locator('input[type="file"][accept=".spc,.txt,text/plain"]').setInputFiles({
    name: "High BPM SkyAreas.spc",
    mimeType: "text/plain",
    buffer: Buffer.from(highBpmSkyAreaChart, "utf8"),
  });

  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox").selectOption("forbidden");
  await dialog.getByRole("button", { name: "导入并创建工程" }).click();

  const viewport = page.getByTestId("perspective-editor");
  await expect(page.getByText("音符 3", { exact: true })).toBeVisible();
  await waitForSceneReady(viewport);
  const box = await viewport.boundingBox();
  expect(box).not.toBeNull();
  const layout = createPerspectiveLayout(box!.width, box!.height);
  const depthForMilliseconds = (milliseconds: number) => (
    milliseconds * 1_000 * DEFAULT_TRACK_SPEED / TRACK_VISUAL_LENGTH_US
  );

  await viewport.click({ position: skyPoint(layout, 0.3, depthForMilliseconds(250)) });
  await expect(page.getByText("SKYAREA", { exact: true })).toBeVisible();
  await viewport.click({
    position: skyPoint(layout, 0.5, depthForMilliseconds(751)),
    modifiers: ["Control"],
  });
  await viewport.click({
    position: skyPoint(layout, 0.7, depthForMilliseconds(1253)),
    modifiers: ["Control"],
  });
  await expect(page.getByText("已选择 3 个对象", { exact: true })).toBeVisible();
  const mergeButton = page.getByRole("button", { name: "合并 SkyArea", exact: true });
  await expect(mergeButton).toBeDisabled();

  await viewport.click({ position: { x: layout.viewport.x + 5, y: layout.viewport.y + 5 } });
  await expect(mergeButton).toHaveCount(0);
  await viewport.click({
    position: skyPoint(layout, 0.3, depthForMilliseconds(250)),
  });
  await viewport.click({
    position: skyPoint(layout, 0.5, depthForMilliseconds(751)),
    modifiers: ["Control"],
  });
  await expect(page.getByText("已选择 2 个对象", { exact: true })).toBeVisible();
  const pairMergeButton = page.getByRole("button", { name: "合并 SkyArea", exact: true });
  await expect(pairMergeButton).toBeEnabled();
  await pairMergeButton.click();
  await expect(page.getByText("音符 2", { exact: true })).toBeVisible();
  await expect(page.getByText("1 / 2 段", { exact: true })).toBeVisible();
});

test("aligns SKY placement and gestures to the selected horizontal denominator", async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto("/");
  await page.getByRole("button", { name: "新建工程" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("工程名").fill("Horizontal Snap Test");
  await dialog.getByRole("button", { name: "创建工程" }).click();

  const viewport = page.getByTestId("perspective-editor");
  await waitForSceneReady(viewport);
  const horizontalSnap = page.getByLabel("水平对齐");
  const horizontalDenominator = page.getByLabel("水平分母");
  await expect(horizontalSnap).toBeChecked();
  await expect(horizontalDenominator).toHaveValue("64");
  await expect(viewport).toHaveAttribute("data-sky-horizontal-grid-visible", "true");
  await expect(viewport).toHaveAttribute("data-sky-horizontal-grid-lines", "65");
  await horizontalDenominator.selectOption("32");
  await expect(viewport).toHaveAttribute("data-sky-horizontal-grid-lines", "33");
  await horizontalDenominator.selectOption("64");
  const skyTimingGrid = page.getByRole("button", { name: "SKY 网格", exact: true });
  await skyTimingGrid.click();
  await expect(viewport).toHaveAttribute("data-sky-grid-visible", "true");
  await expect(viewport).toHaveAttribute("data-sky-horizontal-grid-lines", "65");
  await skyTimingGrid.click();
  await expect(viewport).toHaveAttribute("data-sky-grid-visible", "false");
  expect(await page.locator(".topbar").evaluate((element) => (
    element.scrollWidth <= element.clientWidth
  ))).toBe(true);

  const box = await viewport.boundingBox();
  expect(box).not.toBeNull();
  const layout = createPerspectiveLayout(box!.width, box!.height);
  await page.getByText("右 Flick", { exact: true }).click();
  await viewport.click({ position: skyPoint(layout, 0.5, 0.4) });
  await expect(page.getByText("音符 1", { exact: true })).toBeVisible();

  const flickCenter = page.getByText("中心", { exact: true }).locator("..").locator("input");
  const flickWidth = page.getByText("宽度", { exact: true }).locator("..").locator("input");
  const flickTime = page.getByText("时间 (ms)", { exact: true }).locator("..").locator("input");
  expectHorizontalGridValue(await flickCenter.inputValue(), 64);
  expectHorizontalGridValue(await flickWidth.inputValue(), 64);
  const flickDepth = Number(await flickTime.inputValue()) * 1_000
    / Number(await viewport.getAttribute("data-visible-end-us"));
  const initialCenter = rationalInputNumber(await flickCenter.inputValue());
  const initialWidth = rationalInputNumber(await flickWidth.inputValue());
  const rightHandle = skyPoint(layout, initialCenter + initialWidth / 2, flickDepth);
  await viewport.hover({ position: rightHandle });
  await expect.poll(async () => viewport.locator("canvas").evaluate((canvas) => getComputedStyle(canvas).cursor))
    .toBe("ew-resize");
  await page.mouse.down();
  for (const targetRatio of [0.625, 0.626, 0.627]) {
    const target = skyPoint(layout, targetRatio, flickDepth);
    await page.mouse.move(box!.x + target.x, box!.y + target.y);
    await expect(page.locator(".validation-heading .issue-count")).toHaveText("0");
  }
  await page.mouse.up();
  expectHorizontalGridValue(await flickCenter.inputValue(), 64);
  expectHorizontalGridValue(await flickWidth.inputValue(), 64);
  expect(rationalInputNumber(await flickCenter.inputValue())).toBe(initialCenter);
  expect(rationalInputNumber(await flickWidth.inputValue())).toBe(0.25);

  const leftHandle = skyPoint(layout, initialCenter - 0.125, flickDepth);
  await viewport.hover({ position: leftHandle });
  await expect.poll(async () => viewport.locator("canvas").evaluate((canvas) => getComputedStyle(canvas).cursor))
    .toBe("ew-resize");
  await page.mouse.down();
  const leftTarget = skyPoint(layout, 0.375, flickDepth);
  await page.mouse.move(box!.x + leftTarget.x, box!.y + leftTarget.y);
  await page.mouse.up();
  expect(rationalInputNumber(await flickCenter.inputValue())).toBe(initialCenter);
  expect(rationalInputNumber(await flickWidth.inputValue())).toBe(0.25);

  const movedCenter = rationalInputNumber(await flickCenter.inputValue());
  const movedDepth = Number(await flickTime.inputValue()) * 1_000
    / Number(await viewport.getAttribute("data-visible-end-us"));
  await viewport.hover({ position: skyPoint(layout, movedCenter, movedDepth) });
  await page.mouse.down();
  const translated = skyPoint(layout, Math.min(0.88, movedCenter + 0.11), movedDepth);
  await page.mouse.move(box!.x + translated.x, box!.y + translated.y, { steps: 4 });
  await page.mouse.up();
  expectHorizontalGridValue(await flickCenter.inputValue(), 64);
  expectHorizontalGridValue(await flickWidth.inputValue(), 64);

  await page.getByText("SkyArea", { exact: true }).click();
  await viewport.click({ position: skyPoint(layout, 0.3, 0.15) });
  await expect(page.getByText("音符 2", { exact: true })).toBeVisible();
  const skyAreaStartCenter = page.getByText("起点中心", { exact: true }).locator("..").locator("input");
  const skyAreaStartWidth = page.getByText("起点宽度", { exact: true }).locator("..").locator("input");
  const skyAreaStartTime = page.getByText("整链开始 (ms)", { exact: true }).locator("..").locator("input");
  expectHorizontalGridValue(await skyAreaStartCenter.inputValue(), 64);
  expectHorizontalGridValue(await skyAreaStartWidth.inputValue(), 64);
  const skyAreaInitialCenter = rationalInputNumber(await skyAreaStartCenter.inputValue());
  const skyAreaInitialWidth = rationalInputNumber(await skyAreaStartWidth.inputValue());
  const skyAreaDepth = Number(await skyAreaStartTime.inputValue()) * 1_000
    / Number(await viewport.getAttribute("data-visible-end-us"));
  await viewport.hover({
    position: skyPoint(layout, skyAreaInitialCenter + skyAreaInitialWidth / 2, skyAreaDepth),
  });
  await expect.poll(async () => viewport.locator("canvas").evaluate((canvas) => getComputedStyle(canvas).cursor))
    .toBe("ew-resize");
  await page.mouse.down();
  const skyAreaResizeTarget = skyPoint(layout, skyAreaInitialCenter + 12 / 64, skyAreaDepth);
  await page.mouse.move(box!.x + skyAreaResizeTarget.x, box!.y + skyAreaResizeTarget.y);
  await page.mouse.up();
  await expect(page.locator(".validation-heading .issue-count")).toHaveText("0");
  expect(rationalInputNumber(await skyAreaStartCenter.inputValue())).toBe(skyAreaInitialCenter);
  expect(rationalInputNumber(await skyAreaStartWidth.inputValue())).toBe(3 / 8);

  await horizontalSnap.uncheck();
  await expect(horizontalSnap).not.toBeChecked();
  await expect(viewport).toHaveAttribute("data-sky-horizontal-grid-visible", "false");
  await expect(viewport).toHaveAttribute("data-sky-horizontal-grid-lines", "0");
  await page.getByRole("button", { name: "检查器", exact: true }).click();
  await expect(skyAreaStartCenter).toBeVisible();
  await skyAreaStartCenter.fill("1/3");
  await skyAreaStartCenter.press("Enter");
  await expect(skyAreaStartCenter).toHaveValue("1/3");
});

test("keeps aligned SKY drags and arrow keys on discrete grid positions", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "新建工程" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("工程名").fill("Discrete Horizontal Snap Test");
  await dialog.getByRole("button", { name: "创建工程" }).click();

  const viewport = page.getByTestId("perspective-editor");
  await waitForSceneReady(viewport);
  await expect(page.getByLabel("水平对齐")).toBeChecked();
  await page.getByLabel("水平分母").selectOption("16");
  const box = await viewport.boundingBox();
  expect(box).not.toBeNull();
  const layout = createPerspectiveLayout(box!.width, box!.height);

  await page.getByText("右 Flick", { exact: true }).click();
  await viewport.click({ position: skyPoint(layout, 0.5, 0.12) });
  await expect(page.getByText("音符 1", { exact: true })).toBeVisible();
  const center = page.getByText("中心", { exact: true }).locator("..").locator("input");
  const time = page.getByText("时间 (ms)", { exact: true }).locator("..").locator("input");
  await expect(center).toHaveValue("1/2");
  const startTime = Number(await time.inputValue());
  const depth = startTime * 1_000 / Number(await viewport.getAttribute("data-visible-end-us"));
  const moveTo = async (ratio: number, targetDepth: number) => {
    const point = skyPoint(layout, ratio, targetDepth);
    await page.mouse.move(box!.x + point.x, box!.y + point.y, { steps: 3 });
  };

  await viewport.hover({ position: skyPoint(layout, 0.5, depth) });
  await page.mouse.down();
  // Less than half a grid step keeps the exact source position instead of following the pointer.
  await moveTo(0.5 + 0.3 / 16, depth + 0.08);
  await expect.poll(async () => Number(await time.inputValue())).toBeGreaterThan(startTime);
  await expect(center).toHaveValue("1/2");
  await moveTo(0.5 + 1.3 / 16, depth + 0.08);
  await expect(center).toHaveValue("9/16");
  await moveTo(0.5 + 0.2 / 16, depth + 0.08);
  await expect(center).toHaveValue("1/2");
  await page.mouse.up();
  await expect(center).toHaveValue("1/2");
  const movedTime = Number(await time.inputValue());
  expect(movedTime).toBeGreaterThan(startTime);

  await page.keyboard.press("ArrowRight");
  await expect(center).toHaveValue("9/16");
  await page.keyboard.press("ArrowLeft");
  await expect(center).toHaveValue("1/2");
  await page.keyboard.press("ArrowLeft");
  await expect(center).toHaveValue("7/16");
  expect(Number(await time.inputValue())).toBe(movedTime);
  await expect(page.locator(".validation-heading .issue-count")).toHaveText("0");
});

test("drags a selected Hold tail to change its duration", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "新建工程" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("工程名").fill("Hold Duration Handle Test");
  await dialog.getByRole("button", { name: "创建工程" }).click();
  const bpm = page.getByText("基础 BPM", { exact: true }).locator("..").locator("input");
  await bpm.fill("120");
  await bpm.press("Enter");

  const viewport = page.getByTestId("perspective-editor");
  await waitForSceneReady(viewport);
  const box = await viewport.boundingBox();
  expect(box).not.toBeNull();
  const layout = createPerspectiveLayout(box!.width, box!.height);
  const cursor = () => viewport.locator("canvas").evaluate((canvas) => getComputedStyle(canvas).cursor);
  const durationHandle = async () => ({
    x: Number(await viewport.getAttribute("data-duration-handle-x")),
    y: Number(await viewport.getAttribute("data-duration-handle-y")),
  });

  await page.getByText("Hold", { exact: true }).click();
  await viewport.click({ position: groundLaneCoordinatePoint(layout, 2.5, 0.12) });
  await expect(page.locator(".note-chip.hold")).toBeVisible();
  await expect(viewport).toHaveAttribute("data-active-duration-handles", "1");
  const duration = page.getByText("持续时间 (ms)", { exact: true }).locator("..").locator("input");
  const originalDuration = Number(await duration.inputValue());
  expect(originalDuration).toBe(500);
  const holdTime = Number(await page.getByText("时间 (ms)", { exact: true }).locator("..").locator("input").inputValue());
  const holdHead = groundLaneCoordinatePoint(
    layout,
    2.5,
    holdTime * 1_000 / Number(await viewport.getAttribute("data-visible-end-us")),
  );
  // Undo and redo clear the selection, so the Hold is selected again before reading it.
  const reselectHold = async () => {
    await viewport.click({ position: holdHead });
    await expect(page.locator(".note-chip.hold")).toBeVisible();
  };

  const handle = await durationHandle();
  await viewport.hover({ position: handle });
  await expect.poll(cursor).toBe("ns-resize");
  await page.mouse.down();
  await page.mouse.move(box!.x + handle.x, box!.y + handle.y - 70, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => Number(await duration.inputValue())).toBeGreaterThan(originalDuration);
  const longerDuration = Number(await duration.inputValue());
  // Snapped at 120 BPM with the default 16th-note grid.
  expect(longerDuration % 125).toBe(0);
  await expect(page.locator(".validation-heading .issue-count")).toHaveText("0");

  await page.keyboard.press("v");
  await page.keyboard.press("Control+z");
  await reselectHold();
  await expect.poll(async () => Number(await duration.inputValue())).toBe(originalDuration);
  await page.keyboard.press("Control+y");
  await reselectHold();
  await expect.poll(async () => Number(await duration.inputValue())).toBe(longerDuration);

  const longerHandle = await durationHandle();
  await viewport.hover({ position: longerHandle });
  await page.mouse.down();
  await page.mouse.move(box!.x + longerHandle.x, box!.y + longerHandle.y + 40, { steps: 3 });
  await expect.poll(async () => Number(await duration.inputValue())).toBeLessThan(longerDuration);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect.poll(async () => Number(await duration.inputValue())).toBe(longerDuration);

  // Beyond the tail the diamond would swallow other tools' placement clicks.
  await page.getByText("右 Flick", { exact: true }).click();
  await expect(viewport).toHaveAttribute("data-active-duration-handles", "0");
  await page.keyboard.press("v");
  await expect(viewport).toHaveAttribute("data-active-duration-handles", "1");
});

/** Creates a three-segment SkyArea chain and returns helpers for its endpoint rows. */
async function createSkyAreaChain(page: Page, title: string) {
  await page.goto("/");
  await page.getByRole("button", { name: "新建工程" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("工程名").fill(title);
  await dialog.getByRole("button", { name: "创建工程" }).click();

  const viewport = page.getByTestId("perspective-editor");
  await waitForSceneReady(viewport);
  const box = (await viewport.boundingBox())!;
  const layout = createPerspectiveLayout(box.width, box.height);
  const field = (label: string) => page.getByText(label, { exact: true }).locator("..").locator("input");
  const tab = (index: number) => page.locator(".segment-tabs button").nth(index);

  await page.getByText("SkyArea", { exact: true }).click();
  await viewport.click({ position: skyPoint(layout, 0.5, 0.1) });
  await page.getByTitle("从当前末端连续追加").click();
  await page.getByTitle("从当前末端连续追加").click();
  await expect(page.getByText("3 / 3 段", { exact: true })).toBeVisible();
  await tab(0).click();
  const chainStartMs = Number(await field("整链开始 (ms)").inputValue());
  const segmentMs = Number(await field("持续时间 (ms)").inputValue());
  const visibleEndUs = Number(await viewport.getAttribute("data-visible-end-us"));
  /** Depth of chain point 0 (start) to 3 (end) for a chain starting at `startMs`. */
  const depthAt = (pointIndex: number, startMs = chainStartMs) => (
    (startMs + segmentMs * pointIndex) * 1_000 / visibleEndUs
  );
  return { viewport, box, layout, field, tab, depthAt };
}

test("edits each SkyArea endpoint independently with width and centre handles", async ({ page }) => {
  const { viewport, box, layout, field, tab, depthAt } = await createSkyAreaChain(page, "SkyArea Endpoint Handle Test");
  const cursor = () => viewport.locator("canvas").evaluate((canvas) => getComputedStyle(canvas).cursor);
  // Every endpoint of the three segments has its own width pair and centre handle.
  await expect(viewport).toHaveAttribute("data-active-width-handles", "12");
  await expect(viewport).toHaveAttribute("data-active-center-handles", "6");

  /**
   * Drags a handle of chain point `pointIndex`. At a join the previous segment's end owns the
   * lower half of the row (+2 px) and the next segment's start the upper half (-2 px).
   */
  const dragHandle = async (pointIndex: number, fromRatio: number, toRatio: number, rowOffset = 0) => {
    const from = skyPoint(layout, fromRatio, depthAt(pointIndex));
    const to = skyPoint(layout, toRatio, depthAt(pointIndex));
    await viewport.hover({ position: { x: from.x, y: from.y + rowOffset } });
    await expect.poll(cursor).toBe("ew-resize");
    await page.mouse.down();
    await page.mouse.move(box.x + to.x, box.y + to.y + rowOffset, { steps: 4 });
    await page.mouse.up();
  };

  // Lower half of the first join: only the first segment's end widens.
  await dragHandle(1, 0.625, 0.6875, 2);
  await expect(tab(0)).toHaveClass(/active/);
  await expect(field("终点宽度")).toHaveValue("3/8");
  await expect(field("终点中心")).toHaveValue("1/2");
  await tab(1).click();
  await expect(field("起点宽度")).toHaveValue("1/4");

  // The upper handle must preserve a width that cannot be written in 64ths.
  await field("起点宽度").fill("1/3");
  await field("起点宽度").press("Enter");
  await tab(0).click();
  await dragHandle(1, 0.5, 0.5 + 3 / 64, -2);
  await expect(tab(1)).toHaveClass(/active/);
  await expect(field("起点中心")).toHaveValue("35/64");
  await expect(field("起点宽度")).toHaveValue("1/3");
  await expect(field("终点中心")).toHaveValue("1/2");
  await tab(0).click();
  await expect(field("终点中心")).toHaveValue("1/2");
  await expect(field("终点宽度")).toHaveValue("3/8");

  // The chain end has a full centre handle and keeps its width while moving.
  await dragHandle(3, 0.5, 0.5 - 4 / 64);
  await expect(tab(2)).toHaveClass(/active/);
  await expect(field("终点中心")).toHaveValue("7/16");
  await expect(field("终点宽度")).toHaveValue("1/4");
  await expect(field("起点中心")).toHaveValue("1/2");
  await expect(page.locator(".validation-heading .issue-count")).toHaveText("0");

  await page.keyboard.press("Control+z");
  await page.getByRole("button", { name: "下一个对象" }).click();
  await tab(2).click();
  await expect(field("终点中心")).toHaveValue("1/2");
  await tab(1).click();
  await expect(field("起点中心")).toHaveValue("35/64");
});

test("moves the clicked SkyArea segment and the whole chain after a double-click", async ({ page }) => {
  const { viewport, box, layout, field, tab, depthAt } = await createSkyAreaChain(page, "SkyArea Segment Move Test");
  /**
   * Depth of the second segment's middle for a chain starting at `startMs`: halfway between the
   * endpoint rows on screen, clear of the handles of both rows.
   */
  const secondSegmentMiddleDepth = (startMs?: number) => depthAtY(
    layout,
    "sky",
    (skyPoint(layout, 0.5, depthAt(1, startMs)).y + skyPoint(layout, 0.5, depthAt(2, startMs)).y) / 2,
  )!;
  const middleDepth = secondSegmentMiddleDepth();
  // Off the centre line, beside the first segment's time diamond just above the first join.
  const at = (ratio: number, depth = middleDepth) => skyPoint(layout, ratio, depth);
  const drag = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
    await page.mouse.move(box.x + from.x, box.y + from.y);
    await page.mouse.down();
    await page.mouse.move(box.x + to.x, box.y + to.y, { steps: 5 });
  };
  const scope = page.locator(".skyarea-scope-note");
  const chainStart = field("整链开始 (ms)");

  await page.keyboard.press("v");
  await viewport.click({ position: at(0.5 + 5 / 64) });
  await expect(viewport).toHaveAttribute("data-skyarea-selection-scope", "segment");
  await expect(tab(1)).toHaveClass(/active/);
  await expect(scope).toHaveAttribute("data-scope", "segment");

  // A segment drag moves only that segment sideways; the chain keeps its time. Waiting past the
  // double-click interval keeps the drag's press from completing a double-click on the segment.
  await page.waitForTimeout(600);
  const segmentTarget = at(0.5 + 8 / 64);
  await drag(at(0.5 + 5 / 64), { x: segmentTarget.x, y: segmentTarget.y - 12 });
  await expect(page.locator(".status-message"))
    .toHaveText("分段选择只水平移动当前段；双击 SkyArea 选中整体后可移动时间");
  await page.mouse.up();
  await expect(field("起点中心")).toHaveValue("35/64");
  await expect(field("终点中心")).toHaveValue("35/64");
  await tab(0).click();
  const originalStartMs = Number(await chainStart.inputValue());
  await expect(field("终点中心")).toHaveValue("1/2");
  await tab(2).click();
  await expect(field("起点中心")).toHaveValue("1/2");

  // Left/Right apply the same segment scope, one grid step per press.
  await viewport.click({ position: at(0.5 + 8 / 64) });
  await expect(tab(1)).toHaveClass(/active/);
  await page.keyboard.press("ArrowLeft");
  await expect(field("起点中心")).toHaveValue("17/32");
  await tab(0).click();
  await expect(field("终点中心")).toHaveValue("1/2");

  // A double-click selects the whole SkyArea; dragging it then moves every segment and time.
  await page.waitForTimeout(600);
  await viewport.dblclick({ position: at(0.5 + 7 / 64) });
  await expect(viewport).toHaveAttribute("data-skyarea-selection-scope", "whole");
  await expect(scope).toHaveAttribute("data-scope", "whole");
  await drag(at(0.5 + 7 / 64), at(0.5 + 5 / 64, middleDepth + 0.08));
  await page.mouse.up();
  await expect(viewport).toHaveAttribute("data-skyarea-selection-scope", "whole");
  await tab(0).click();
  await expect.poll(async () => Number(await chainStart.inputValue())).toBeGreaterThan(originalStartMs);
  await expect(field("起点中心")).toHaveValue("15/32");
  await tab(1).click();
  await expect(field("起点中心")).toHaveValue("1/2");
  await tab(2).click();
  await expect(field("终点中心")).toHaveValue("15/32");
  await expect(page.locator(".validation-heading .issue-count")).toHaveText("0");

  // Clicking a segment of the whole selection without dragging selects just that segment.
  await tab(0).click();
  const movedStartMs = Number(await chainStart.inputValue());
  await viewport.click({ position: at(0.5 + 5 / 64, secondSegmentMiddleDepth(movedStartMs)) });
  await expect(viewport).toHaveAttribute("data-skyarea-selection-scope", "segment");
  await expect(tab(1)).toHaveClass(/active/);
  await expect(field("起点中心")).toHaveValue("1/2");
  await tab(0).click();
  expect(Number(await chainStart.inputValue())).toBe(movedStartMs);
});

test("falls back to Canvas when WebGL is unavailable for a dense native chart", async ({ page }) => {
  await page.addInitScript(() => {
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (contextId, options) {
      if (contextId === "webgl" || contextId === "webgl2") return null;
      return originalGetContext.call(this, contextId, options);
    };
  });
  await page.goto("/");
  await page.locator('input[type="file"][accept=".spc,.txt,text/plain"]').setInputFiles({
    name: "dense-native-chart.spc",
    mimeType: "text/plain",
    buffer: Buffer.from(sampleLikeNativeChart(), "utf8"),
  });
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("工程名").fill("Dense Native Chart");
  await dialog.getByRole("combobox").selectOption("forbidden");
  await dialog.getByRole("button", { name: "导入并创建工程" }).click();

  const viewport = page.getByTestId("perspective-editor");
  await expect(viewport.locator("canvas")).toBeVisible();
  await expect(viewport).toHaveAttribute("data-renderer", "canvas");
  await expect(viewport).toHaveAttribute("data-visible-skyarea-segments", "2");
  await expect(viewport).toHaveAttribute("data-visible-note-heads", "0");
  await expect(viewport.getByRole("alert")).toHaveCount(0);
  await expect(page.getByText("音符 550", { exact: true })).toBeVisible();
  await expect(page.getByText("事件 11", { exact: true })).toBeVisible();
});

test("normalizes native-millisecond duration displays without rewriting untouched values", async ({ page }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto("/");
  await page.getByRole("button", { name: "新建工程" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("工程名").fill("Millisecond Duration Test");
  await dialog.getByRole("button", { name: "创建工程" }).click();
  await page.locator(".inspector-panel .field-row").filter({ hasText: "基础 BPM" }).locator("input")
    .fill("105");

  const viewport = page.getByTestId("perspective-editor");
  await waitForSceneReady(viewport);
  const box = await viewport.boundingBox();
  expect(box).not.toBeNull();
  const layout = createPerspectiveLayout(box?.width ?? 800, box?.height ?? 500);
  await page.getByText("Hold", { exact: true }).click();
  await viewport.click({ position: groundLaneCoordinatePoint(layout, 2.5, 0.6) });

  const beats = page.locator(".inspector-panel .field-row").filter({ hasText: "持续拍数" }).locator("input");
  const milliseconds = page.locator(".inspector-panel .field-row").filter({ hasText: "持续时间 (ms)" }).locator("input");
  await milliseconds.fill("570");
  await milliseconds.press("Tab");
  await expect(milliseconds).toHaveValue("570");
  await expect(beats).toHaveValue("1");

  await milliseconds.fill("568");
  await milliseconds.press("Tab");
  await expect(milliseconds).toHaveValue("568");
  await expect(beats).not.toHaveValue("1");

  await milliseconds.fill("570");
  await milliseconds.press("Tab");
  await expect(beats).toHaveValue("1");

  await beats.click();
  await page.locator(".inspector-panel .field-row").filter({ hasText: "起始轨道" }).locator("input").click();
  await expect(milliseconds).toHaveValue("570");
  expect(pageErrors).toEqual([]);
});

test("validates transport controls and previews visual lane events", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "新建工程" }).click();
  await page.getByRole("dialog").getByLabel("工程名").fill("Control Details Test");
  await page.getByRole("dialog").getByRole("button", { name: "创建工程" }).click();

  const timeInput = page.locator(".time-field input");
  await expect(timeInput).toHaveCSS("appearance", "textfield");
  const rateInput = page.getByRole("textbox", { name: "播放倍率" });
  const ratePresets = page.getByLabel("常用播放倍率");
  await expect(rateInput).toHaveValue("1.00");
  await expect(rateInput).toHaveCSS("width", "72px");
  await expect(ratePresets).toBeVisible();
  await expect(ratePresets.locator("option")).toHaveCount(8);
  await expect(ratePresets.locator("option").nth(1)).toHaveText("0.25");
  await ratePresets.click();
  await expect(ratePresets).toBeFocused();
  await ratePresets.selectOption("1.50");
  await expect(rateInput).toHaveValue("1.50");
  await expect(ratePresets).toHaveValue("");
  await rateInput.fill("1.235");
  await rateInput.press("Enter");
  await expect(rateInput).toHaveValue("1.24");
  await rateInput.fill("9.995");
  await rateInput.press("Enter");
  await expect(rateInput).toHaveValue("1.24");
  await expect(page.getByText("播放倍率必须是 0.01–9.99 的普通十进制数字", { exact: true })).toBeVisible();

  const snapSelect = page.locator(".secondary-controls label").filter({ hasText: "分音" }).locator("select");
  await expect(snapSelect.locator("option").nth(0)).toHaveText("4分音");
  await expect(snapSelect.locator("option").nth(1)).toHaveText("8分音");
  await expect(snapSelect.locator('option[value="4"]')).toHaveText("16分音");

  const viewport = page.getByTestId("perspective-editor");
  await expect(viewport.locator("canvas")).toBeVisible();
  const box = await viewport.boundingBox();
  expect(box).not.toBeNull();
  const layout = createPerspectiveLayout(box!.width, box!.height);
  await page.getByLabel("吸附").uncheck();
  await timeInput.fill("0.500");
  await timeInput.press("Enter");
  await viewport.hover();
  await page.mouse.wheel(0, 100);
  expect(Number(await timeInput.inputValue())).toBeLessThan(0.5);
  await page.mouse.wheel(0, -100);
  expect(Number(await timeInput.inputValue())).toBeCloseTo(0.5, 2);
  await timeInput.fill("0");
  await timeInput.press("Enter");

  const eventDepth = 0.62;
  const lane = 2;
  const laneSurfacePoint = groundLaneCoordinatePoint(layout, lane + 0.5, eventDepth);
  await page.getByRole("button", { name: /轨道显示/ }).click();
  await viewport.click({ position: laneSurfacePoint });
  await expect(page.locator(".inspector-title").getByText("轨道显示", { exact: true })).toBeVisible();
  await expect(page.getByText("写入原生 lane(...)；仅控制编辑器中的轨道视觉，不限制放键。", { exact: true })).toBeVisible();
  await expect(page.getByText("显示", { exact: true }).locator("..").locator('input[type="checkbox"]')).not.toBeChecked();
  await expect(viewport).toHaveAttribute("data-disabled-lane-intervals", "1");

  await page.getByText("Tap", { exact: true }).click();
  await viewport.click({ position: groundLaneCoordinatePoint(layout, lane + 0.5, 0.2) });
  await expect(page.getByText("音符 1", { exact: true })).toBeVisible();

  const laneMarker = groundLaneTimePoint(layout, lane, eventDepth);
  await page.keyboard.press("v");
  await viewport.click({ position: laneMarker });
  await page.keyboard.press("ArrowRight");
  await expect(page.getByText("轨道", { exact: true }).locator("..").locator("input")).toHaveValue("3");

  const sameTimeDepth = eventDepth;
  const sameTimeGround = groundLaneCoordinatePoint(layout, 4.5, sameTimeDepth);
  await page.getByText("Tap", { exact: true }).click();
  await viewport.click({ position: sameTimeGround });
  await page.getByText("BPM", { exact: true }).click();
  await viewport.click({ position: groundLaneCoordinatePoint(layout, 1.5, sameTimeDepth) });
  await page.getByText("流速", { exact: true }).click();
  await viewport.click({ position: groundLaneCoordinatePoint(layout, 2.5, sameTimeDepth) });
  await expect(page.getByText("事件 3", { exact: true })).toBeVisible();
  const expectedTimeY = groundTimePoint(layout, sameTimeDepth).y;
  expect(expectedTimeY).toBeGreaterThan(layout.farGroundY);
  await page.screenshot({ path: "test-results/control-event-alignment-smoke.png", fullPage: true });

  // Remove the only lane row externally while leaving the manifest mirror intact.
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: /^保存/ }).click();
  const download = await downloadPromise;
  const portable = JSON.parse(await readFile(await download.path(), "utf8"));
  const difficulty = portable.manifest.charts[0].difficulty;
  expect(portable.manifest.charts[0].editorExtensions.laneVisibility).toHaveLength(1);
  portable.charts[difficulty] = portable.charts[difficulty].replace(/^lane\(.+\)$/m, "");
  await page.locator('input[type="file"][accept=".json,.ifproj.json"]').setInputFiles({
    name: "edited.ifproj.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(portable)),
  });
  await expect(page.getByText("事件 2", { exact: true })).toBeVisible();
  await expect(viewport).toHaveAttribute("data-disabled-lane-intervals", "0");
});

test("aligns perspective wheel seeks to the active snap grid", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "新建工程" }).click();
  await page.getByRole("dialog").getByLabel("工程名").fill("Perspective Snap Wheel Test");
  await page.getByRole("dialog").getByRole("button", { name: "创建工程" }).click();

  const viewport = page.getByTestId("perspective-editor");
  const timeline = page.getByTestId("timeline-scrubber");
  const timingTools = page.locator(".timeline-timing-tools");
  const clock = page.locator(".time-field input");
  await expect(viewport.locator("canvas")).toBeVisible();
  await expect(page.getByLabel("吸附")).toBeChecked();

  await timeline.getByRole("button", { name: "定时工具" }).click();
  await page.getByLabel("当前 BPM").fill("120");
  await page.getByLabel("当前 BPM").press("Enter");
  await clock.fill("0.500");
  await clock.press("Enter");
  await timingTools.getByRole("button", { name: "+1 ms", exact: true }).click();
  await expect(timeline).toHaveAttribute("data-beat-zero-us", "1000");

  const expectTimeNear = async (targetUs: number) => {
    await expect.poll(async () => Math.abs(
      Number(await clock.inputValue()) * 1_000_000 - targetUs,
    )).toBeLessThan(1_000);
  };

  await viewport.hover();
  await page.mouse.wheel(0, -100);
  await expectTimeNear(501_000);

  await clock.fill("0.500");
  await clock.press("Enter");
  await viewport.hover();
  await page.mouse.wheel(0, 100);
  await expectTimeNear(376_000);

  await clock.fill("0.700");
  await clock.press("Enter");
  await viewport.hover();
  await page.keyboard.down("Shift");
  await page.mouse.wheel(0, 100);
  await page.keyboard.up("Shift");
  await expectTimeNear(501_000);

  await clock.fill("0.501");
  await clock.press("Enter");
  await viewport.hover();
  await page.mouse.wheel(0, -100);
  await expectTimeNear(626_000);

  await clock.fill("-5");
  await clock.press("Enter");
  await viewport.hover();
  await page.mouse.wheel(0, 100);
  await expectTimeNear(-5_000_000);
});

test("keeps the transport cursor synchronized across perspective navigation and selection", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "新建工程" }).click();
  await page.getByRole("dialog").getByLabel("工程名").fill("Perspective Cursor Sync Test");
  await page.getByRole("dialog").getByRole("button", { name: "创建工程" }).click();

  const viewport = page.getByTestId("perspective-editor");
  const clock = page.locator(".time-field input");
  const timeline = page.getByTestId("timeline-scrubber");
  await expect(viewport.locator("canvas")).toBeVisible();
  await page.getByLabel("吸附").uncheck();
  const box = await viewport.boundingBox();
  expect(box).not.toBeNull();
  const layout = createPerspectiveLayout(box!.width, box!.height);
  const laneCoordinate = 2.5;

  await page.getByText("Tap", { exact: true }).click();
  await viewport.click({ position: groundLaneCoordinatePoint(layout, laneCoordinate, 0.55) });
  const noteTimeUs = Number(await page.getByLabel("时间 (ms)").inputValue()) * 1_000;
  expect(noteTimeUs).toBeGreaterThan(0);
  await page.keyboard.press("v");
  await clock.fill("0");
  await clock.press("Enter");

  await viewport.hover();
  await page.mouse.wheel(0, -100);
  await expect.poll(async () => Number(await clock.inputValue())).toBeGreaterThan(0);
  const wheelTimeUs = Number(await clock.inputValue()) * 1_000_000;

  const rateInput = page.getByRole("textbox", { name: "播放倍率" });
  await rateInput.fill("1.25");
  await rateInput.press("Enter");
  await expect.poll(async () => Math.abs(Number(await clock.inputValue()) * 1_000_000 - wheelTimeUs))
    .toBeLessThan(2_000);
  await timeline.getByRole("button", { name: "定时工具" }).click();
  await page.getByRole("button", { name: "+0.01", exact: true }).click();
  await page.getByRole("button", { name: "属性", exact: true }).click();
  await expect.poll(async () => Math.abs(Number(await clock.inputValue()) * 1_000_000 - wheelTimeUs))
    .toBeLessThan(2_000);
  await page.locator('input[type="file"][accept*="image/png"]').setInputFiles({
    name: "cursor-sync.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    ),
  });
  await expect(page.getByRole("button", { name: /cursor-sync\.png/ })).toBeVisible();
  await expect.poll(async () => Math.abs(Number(await clock.inputValue()) * 1_000_000 - wheelTimeUs))
    .toBeLessThan(2_000);

  await timeline.getByRole("button", { name: "循环播放" }).click();
  await expect(timeline).toHaveAttribute("data-loop-enabled", "true");
  await expect.poll(async () => Math.abs(Number(await clock.inputValue()) * 1_000_000 - wheelTimeUs))
    .toBeLessThan(2_000);

  const notePointAt = (currentTimeUs: number) => groundLaneCoordinatePoint(
    layout,
    laneCoordinate,
    (noteTimeUs - currentTimeUs) * DEFAULT_TRACK_SPEED / TRACK_VISUAL_LENGTH_US,
  );
  await waitForSceneReady(viewport);
  await viewport.click({ position: notePointAt(wheelTimeUs) });
  await expect(page.locator(".inspector-title").getByText("TAP", { exact: true })).toBeVisible();
  await expect.poll(async () => Math.abs(Number(await clock.inputValue()) * 1_000_000 - wheelTimeUs))
    .toBeLessThan(2_000);

  await page.keyboard.down("Control");
  await viewport.click({ position: notePointAt(wheelTimeUs) });
  await page.keyboard.up("Control");
  await expect.poll(async () => Math.abs(Number(await clock.inputValue()) * 1_000_000 - wheelTimeUs))
    .toBeLessThan(2_000);

  const notePoint = notePointAt(wheelTimeUs);
  await page.mouse.move(box!.x + notePoint.x - 28, box!.y + notePoint.y - 20);
  await page.mouse.down();
  await page.mouse.move(box!.x + notePoint.x + 28, box!.y + notePoint.y + 20, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator(".inspector-title").getByText("TAP", { exact: true })).toBeVisible();
  await expect.poll(async () => Math.abs(Number(await clock.inputValue()) * 1_000_000 - wheelTimeUs))
    .toBeLessThan(2_000);

  await timeline.getByRole("button", { name: "循环播放" }).click();
  await expect(timeline).toHaveAttribute("data-loop-enabled", "false");
  const scrubHandleX = box!.x + Math.max(6, layout.leftBottom - 30) + 12;
  const scrubHandleY = box!.y + layout.groundJudgeY;
  await page.mouse.move(scrubHandleX, scrubHandleY);
  await page.mouse.down();
  await page.mouse.move(scrubHandleX, scrubHandleY - 24, { steps: 5 });
  await page.mouse.up();
  const scrubbedTimeUs = Number(await clock.inputValue()) * 1_000_000;
  expect(scrubbedTimeUs).toBeGreaterThan(wheelTimeUs);

  await viewport.click({ position: notePointAt(scrubbedTimeUs) });
  await expect.poll(async () => Math.abs(Number(await clock.inputValue()) * 1_000_000 - scrubbedTimeUs))
    .toBeLessThan(2_000);
  await page.locator(".play-button").click();
  await expect(page.locator(".play-button")).toHaveText("Ⅱ");
  await expect.poll(async () => Number(await clock.inputValue()) * 1_000_000)
    .toBeGreaterThan(scrubbedTimeUs + 20_000);
  await page.locator(".play-button").click();
});

test("keeps native text undo and commits the current-time draft explicitly", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "新建工程" }).click();
  await page.getByRole("dialog").getByLabel("工程名").fill("Native Input Test");
  await page.getByRole("dialog").getByRole("button", { name: "创建工程" }).click();

  const title = page.locator(".inspector-panel .field-row").filter({ hasText: "曲名" }).locator("input");
  await title.click();
  await title.press("End");
  await title.type(" changed");
  await expect(title).toHaveValue("Native Input Test changed");
  await title.press("Control+Z");
  await expect(title).toHaveValue("Native Input Test");

  const clock = page.getByRole("spinbutton", { name: "当前时间", exact: true });
  await expect(clock).toHaveValue("0.000");
  await clock.fill("1.234");
  await clock.press("Escape");
  await expect(clock).toHaveValue("0.000");
  await clock.fill("1.234");
  await clock.press("Enter");
  await expect(clock).toHaveValue("1.234");
});

test("blocks delete and undo shortcuts while playback is active", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "新建工程" }).click();
  await page.getByRole("dialog").getByLabel("工程名").fill("Playback Guard Test");
  await page.getByRole("dialog").getByRole("button", { name: "创建工程" }).click();

  const viewport = page.getByTestId("perspective-editor");
  await waitForSceneReady(viewport);
  const box = await viewport.boundingBox();
  expect(box).not.toBeNull();
  const layout = createPerspectiveLayout(box!.width, box!.height);
  await page.getByText("Tap", { exact: true }).click();
  await viewport.click({ position: groundLaneCoordinatePoint(layout, 2.5, 0.5) });
  await expect(page.getByText("音符 1", { exact: true })).toBeVisible();

  await page.locator(".play-button").click();
  await expect(page.locator(".play-button")).toHaveText("Ⅱ");
  await viewport.focus();
  await page.keyboard.press("Delete");
  await page.keyboard.press("Control+Z");
  await expect(page.getByText("音符 1", { exact: true })).toBeVisible();
  await expect(page.getByText("TAP", { exact: true })).toBeVisible();

  await page.locator(".play-button").click();
  await page.keyboard.press("Control+Z");
  await expect(page.getByText("音符 0", { exact: true })).toBeVisible();
});

test("parses portable projects before confirmation and preserves the current session on cancel", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "新建工程" }).click();
  await page.getByRole("dialog").getByLabel("工程名").fill("Original Project");
  await page.getByRole("dialog").getByRole("button", { name: "创建工程" }).click();
  await page.locator('input[type="file"][accept*="audio"]').setInputFiles({
    name: "original.wav",
    mimeType: "audio/wav",
    buffer: silentWav(5),
  });
  await expect(page.getByRole("button", { name: /original\.wav/ })).toBeVisible();
  await page.locator(".play-button").click();
  await expect(page.locator(".play-button")).toHaveText("Ⅱ");

  const portableInput = page.locator('input[type="file"][accept=".json,.ifproj.json"]');
  page.once("dialog", (dialog) => dialog.dismiss());
  await portableInput.setInputFiles({
    name: "replacement.ifproj.json",
    mimeType: "application/json",
    buffer: portableProject("Replacement Project", "replacement.ogg"),
  });
  await expect(page.locator(".project-title")).toHaveText("Original Project");
  await expect(page.getByRole("button", { name: /original\.wav/ })).toBeVisible();
  await expect(page.locator(".play-button")).toHaveText("Ⅱ");

  page.once("dialog", (dialog) => dialog.accept());
  await portableInput.setInputFiles({
    name: "replacement.ifproj.json",
    mimeType: "application/json",
    buffer: portableProject("Replacement Project", "replacement.ogg"),
  });
  await expect(page.locator(".project-title")).toHaveText("Replacement Project");
  await expect(page.getByRole("button", { name: /重新选择音频：replacement\.ogg/ })).toBeVisible();
  await expect(page.locator(".play-button")).toHaveText("▶");

  await portableInput.setInputFiles({
    name: "same-id-newer.ifproj.json",
    mimeType: "application/json",
    buffer: portableProject("Same ID Newer Project"),
  });
  await expect(page.locator(".project-title")).toHaveText("Same ID Newer Project");
  await expect(page.getByRole("button", { name: /replacement\.ogg/ })).toHaveCount(0);
});

test("moves notes, repeats Down, resizes SKY edges, and force-places with right click", async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto("/");
  await page.getByRole("button", { name: "新建工程" }).click();
  await page.getByRole("dialog").getByLabel("工程名").fill("Move Test");
  await page.getByRole("dialog").getByRole("button", { name: "创建工程" }).click();
  await page.getByText("基础 BPM", { exact: true }).locator("..").locator("input").fill("120");
  const timingToggle = page.getByRole("button", { name: "定时工具" });
  await timingToggle.click();
  await expect(page.locator(".timeline-timing-tools")).toBeVisible();
  await timingToggle.click();
  await expect(page.locator(".timeline-timing-tools")).toBeHidden();

  const viewport = page.getByTestId("perspective-editor");
  await waitForSceneReady(viewport);
  const box = await viewport.boundingBox();
  expect(box).not.toBeNull();
  const width = box?.width ?? 800;
  const height = box?.height ?? 500;
  const layout = createPerspectiveLayout(width, height);
  await expect.poll(async () => Number(await viewport.getAttribute("data-ground-far-y")))
    .toBeCloseTo(layout.farGroundY, 3);

  const tapPoint = groundLaneCoordinatePoint(layout, 2.5, 0.35);
  await page.getByText("Tap", { exact: true }).click();
  await viewport.click({ position: tapPoint });
  const noteTime = page.getByText("时间 (ms)", { exact: true }).locator("..").locator("input");
  const laneStart = page.getByText("起始轨道", { exact: true }).locator("..").locator("input");
  const initialTime = Number(await noteTime.inputValue());
  await page.keyboard.press("ArrowUp");
  expect(Number(await noteTime.inputValue())).toBeGreaterThan(initialTime);
  await page.keyboard.press("ArrowDown");
  const firstDown = Number(await noteTime.inputValue());
  await page.keyboard.press("ArrowDown");
  const secondDown = Number(await noteTime.inputValue());
  expect(secondDown).toBeLessThan(firstDown);
  await page.keyboard.press("ArrowRight");
  await expect(laneStart).toHaveValue("3");

  const visibleEndUs = Number(await viewport.getAttribute("data-visible-end-us"));
  const tapDepth = Number(await noteTime.inputValue()) * 1_000 / visibleEndUs;
  const movedTap = groundLaneCoordinatePoint(layout, 4.5, Math.min(0.8, tapDepth + 0.08));
  const tapOrigin = groundLaneCoordinatePoint(layout, 3.5, tapDepth);
  await viewport.hover({ position: tapOrigin });
  await page.mouse.down();
  await page.mouse.move((box?.x ?? 0) + movedTap.x, (box?.y ?? 0) + movedTap.y, { steps: 5 });
  await page.mouse.up();
  await expect(laneStart).toHaveValue("4");

  const holdPoint = groundLaneCoordinatePoint(layout, 1.5, 0.42);
  await page.getByText("Hold", { exact: true }).click();
  await viewport.click({ position: holdPoint });
  const holdDuration = page.getByText("持续时间 (ms)", { exact: true }).locator("..").locator("input");
  const originalDuration = await holdDuration.inputValue();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowUp");
  await expect(page.getByText("起始轨道", { exact: true }).locator("..").locator("input")).toHaveValue("2");
  await expect(holdDuration).toHaveValue(originalDuration);

  await page.getByLabel("吸附").uncheck();
  const skyAreaStart = skyPoint(layout, 0.5, 0.03);
  const skyAreaBody = skyPoint(layout, 0.5, 0.15);
  await page.getByText("SkyArea", { exact: true }).click();
  await viewport.click({ position: skyAreaStart });
  await expect(viewport).toHaveAttribute("data-active-width-handles", "4");
  await expect(viewport).toHaveAttribute("data-active-duration-handles", "1");
  const skyAreaStartTime = page.getByText("整链开始 (ms)", { exact: true }).locator("..").locator("input");
  const skyAreaCenter = page.getByText("起点中心", { exact: true }).locator("..").locator("input");
  const skyAreaDuration = page.getByText("持续时间 (ms)", { exact: true }).locator("..").locator("input");
  const oldSkyAreaTime = Number(await skyAreaStartTime.inputValue());
  const oldSkyAreaCenter = rationalInputNumber(await skyAreaCenter.inputValue());
  const oldSkyAreaDuration = Number(await skyAreaDuration.inputValue());
  const skyAreaDurationHandle = {
    x: Number(await viewport.getAttribute("data-duration-handle-x")),
    y: Number(await viewport.getAttribute("data-duration-handle-y")),
  };
  await viewport.hover({ position: skyAreaDurationHandle });
  await expect.poll(async () => viewport.locator("canvas").evaluate((canvas) => getComputedStyle(canvas).cursor))
    .toBe("ns-resize");
  await page.mouse.down();
  await page.mouse.move(
    (box?.x ?? 0) + skyAreaDurationHandle.x,
    (box?.y ?? 0) + skyPoint(layout, oldSkyAreaCenter, 0.85).y - 18,
    { steps: 5 },
  );
  await page.mouse.up();
  await expect.poll(async () => Number(await skyAreaDuration.inputValue())).toBeGreaterThan(oldSkyAreaDuration);
  const longerSkyAreaDuration = Number(await skyAreaDuration.inputValue());

  const currentDurationHandle = {
    x: Number(await viewport.getAttribute("data-duration-handle-x")),
    y: Number(await viewport.getAttribute("data-duration-handle-y")),
  };
  await viewport.hover({ position: currentDurationHandle });
  await page.mouse.down();
  await page.mouse.move(
    (box?.x ?? 0) + currentDurationHandle.x,
    (box?.y ?? 0) + skyPoint(layout, oldSkyAreaCenter, 0.55).y - 18,
    { steps: 5 },
  );
  await page.mouse.up();
  await expect.poll(async () => Number(await skyAreaDuration.inputValue())).toBeLessThan(longerSkyAreaDuration);

  const movedSkyArea = skyPoint(layout, 0.6, 0.3);
  await viewport.hover({ position: skyAreaBody });
  await page.mouse.down();
  await page.mouse.move((box?.x ?? 0) + movedSkyArea.x, (box?.y ?? 0) + movedSkyArea.y, { steps: 5 });
  await page.mouse.up();
  expect(Number(await skyAreaStartTime.inputValue())).toBeGreaterThan(oldSkyAreaTime);
  expect(rationalInputNumber(await skyAreaCenter.inputValue())).toBeGreaterThan(oldSkyAreaCenter);

  const skyAreaCount = page.getByText("音符 3", { exact: true });
  await expect(skyAreaCount).toBeVisible();
  await page.getByText("右 Flick", { exact: true }).click();
  await viewport.click({ position: movedSkyArea });
  await expect(page.getByText("SKYAREA", { exact: true })).toBeVisible();
  await viewport.click({ position: movedSkyArea, button: "right" });
  await expect(page.getByText("音符 4", { exact: true })).toBeVisible();
  await expect(page.getByText("FLICK", { exact: true })).toBeVisible();
  await expect(viewport).toHaveAttribute("data-active-width-handles", "2");

  const flickCenterInput = page.getByText("中心", { exact: true }).locator("..").locator("input");
  const placedFlickCenter = rationalInputNumber(await flickCenterInput.inputValue());
  const placedFlickTimeUs = Number(await noteTime.inputValue()) * 1_000;
  const placedFlickDepth = placedFlickTimeUs / Number(await viewport.getAttribute("data-visible-end-us"));
  const flickOrigin = skyPoint(layout, placedFlickCenter, placedFlickDepth);
  const movedFlick = skyPoint(layout, placedFlickCenter + 0.08, placedFlickDepth + 0.06);
  await viewport.hover({ position: flickOrigin });
  await page.mouse.down();
  await page.mouse.move((box?.x ?? 0) + movedFlick.x, (box?.y ?? 0) + movedFlick.y, { steps: 5 });
  await page.mouse.up();
  expect(rationalInputNumber(await flickCenterInput.inputValue())).toBeGreaterThan(placedFlickCenter);
  expect(Number(await noteTime.inputValue()) * 1_000).toBeGreaterThan(placedFlickTimeUs);

  await page.getByLabel("吸附").uncheck();
  await viewport.click({ position: movedFlick });
  const beforeFreeNudge = rationalInputNumber(await flickCenterInput.inputValue());
  await page.keyboard.down("ArrowRight");
  await page.waitForTimeout(80);
  await page.keyboard.up("ArrowRight");
  expect(rationalInputNumber(await flickCenterInput.inputValue())).toBeGreaterThan(beforeFreeNudge);

  // Make room for symmetric widening after the preceding continuous right nudge. The field shows
  // its old value until the committed edit re-renders the Inspector.
  await flickCenterInput.fill("1/2");
  await flickCenterInput.press("Enter");
  await expect(flickCenterInput).toHaveValue("1/2");
  const flickCenter = rationalInputNumber(await flickCenterInput.inputValue());
  const flickTimeUs = Number(await noteTime.inputValue()) * 1_000;
  const flickDepth = flickTimeUs / Number(await viewport.getAttribute("data-visible-end-us"));
  const oldWidth = rationalInputNumber(
    await page.getByText("宽度", { exact: true }).locator("..").locator("input").inputValue(),
  );
  const rightHandle = skyPoint(layout, flickCenter + oldWidth / 2, flickDepth);
  const widerEdge = skyPoint(layout, Math.min(0.9, flickCenter + 0.22), flickDepth);
  await viewport.hover({ position: rightHandle });
  await expect.poll(async () => viewport.locator("canvas").evaluate((canvas) => getComputedStyle(canvas).cursor))
    .toBe("ew-resize");
  await page.mouse.down();
  await page.mouse.move((box?.x ?? 0) + widerEdge.x, (box?.y ?? 0) + widerEdge.y, { steps: 5 });
  await page.mouse.up();
  expect(rationalInputNumber(await flickCenterInput.inputValue())).toBe(flickCenter);
  expect(rationalInputNumber(
    await page.getByText("宽度", { exact: true }).locator("..").locator("input").inputValue(),
  ))
    .toBeGreaterThan(oldWidth);
});

test("keeps Flick and SkyArea valid while resizing at SKY boundaries", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "新建工程" }).click();
  await page.getByRole("dialog").getByLabel("工程名").fill("SKY Boundary Precision Test");
  await page.getByRole("dialog").getByRole("button", { name: "创建工程" }).click();
  await page.getByLabel("吸附").uncheck();
  await page.getByLabel("水平对齐").uncheck();

  const viewport = page.getByTestId("perspective-editor");
  await expect(viewport.locator("canvas")).toBeVisible();
  const box = await viewport.boundingBox();
  expect(box).not.toBeNull();
  const layout = createPerspectiveLayout(box!.width, box!.height);
  const validationCount = page.locator(".validation-heading .issue-count");
  const validationList = page.locator(".validation-list");
  const commitRational = async (label: string, value: string) => {
    const input = page.getByText(label, { exact: true }).locator("..").locator("input");
    await input.fill(value);
    await input.press("Enter");
    return input;
  };
  const dragSkyWidthHandle = async (ratio: number, depth: number, targetRatios: number[]) => {
    const origin = skyPoint(layout, ratio, depth);
    await viewport.hover({ position: origin });
    await expect.poll(async () => viewport.locator("canvas").evaluate((canvas) => getComputedStyle(canvas).cursor))
      .toBe("ew-resize");
    await page.mouse.down();
    for (const targetRatio of targetRatios) {
      const target = skyPoint(layout, targetRatio, depth);
      await page.mouse.move(box!.x + target.x, box!.y + target.y);
      await expect(validationCount).toHaveText("0");
      await expect(validationList).not.toContainText("超出天空轨道");
    }
    await page.mouse.up();
  };

  await page.getByText("右 Flick", { exact: true }).click();
  await viewport.click({ position: skyPoint(layout, 0.54, 0.3) });
  const flickTime = page.getByText("时间 (ms)", { exact: true }).locator("..").locator("input");
  await commitRational("中心", "27/50");
  await commitRational("宽度", "23/25");
  await expect(validationCount).toHaveText("0");
  const flickDepth = Number(await flickTime.inputValue()) * 1_000
    / Number(await viewport.getAttribute("data-visible-end-us"));
  await dragSkyWidthHandle(0.08, flickDepth, [0.0800005, 0.080001, 0.0800014, 0.0800015]);
  await page.keyboard.press("Control+z");
  await expect(validationCount).toHaveText("0");
  await page.keyboard.press("Control+y");
  await expect(validationCount).toHaveText("0");

  await page.getByText("SkyArea", { exact: true }).click();
  await viewport.click({ position: skyPoint(layout, 0.5, 0.55) });
  const skyAreaStartTime = page.getByText("整链开始 (ms)", { exact: true }).locator("..").locator("input");
  const skyAreaDuration = page.getByText("持续时间 (ms)", { exact: true }).locator("..").locator("input");
  await commitRational("起点中心", "27/50");
  await commitRational("起点宽度", "23/25");
  await expect(validationCount).toHaveText("0");
  const visibleEndUs = Number(await viewport.getAttribute("data-visible-end-us"));
  const startDepth = Number(await skyAreaStartTime.inputValue()) * 1_000 / visibleEndUs;
  await dragSkyWidthHandle(0.08, startDepth, [0.0800005, 0.080001, 0.0800015]);

  await commitRational("终点中心", "23/50");
  await commitRational("终点宽度", "23/25");
  await expect(validationCount).toHaveText("0");
  const endDepth = (Number(await skyAreaStartTime.inputValue()) + Number(await skyAreaDuration.inputValue()))
    * 1_000 / visibleEndUs;
  await dragSkyWidthHandle(0.92, endDepth, [0.9199995, 0.919999, 0.9199985]);
  await page.keyboard.press("Control+z");
  await expect(validationCount).toHaveText("0");
  await page.keyboard.press("Control+y");
  await expect(validationCount).toHaveText("0");
});

test("marquee-selects, pauses on selection, and copies notes with control events", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "新建工程" }).click();
  await page.getByRole("dialog").getByLabel("工程名").fill("Batch Selection Test");
  await page.getByRole("dialog").getByRole("button", { name: "创建工程" }).click();
  const viewport = page.getByTestId("perspective-editor");
  await expect(viewport.locator("canvas")).toBeVisible();
  await page.getByLabel("吸附").uncheck();
  const box = await viewport.boundingBox();
  expect(box).not.toBeNull();
  const layout = createPerspectiveLayout(box!.width, box!.height);
  const first = groundLaneCoordinatePoint(layout, 1.5, 0.32);
  const second = groundLaneCoordinatePoint(layout, 3.5, 0.52);

  await page.getByText("Tap", { exact: true }).click();
  await viewport.click({ position: first });
  await viewport.click({ position: second });
  await expect(page.getByText("音符 2", { exact: true })).toBeVisible();
  await page.keyboard.press("v");
  const startX = (box?.x ?? 0) + Math.min(first.x, second.x) - 30;
  const startY = (box?.y ?? 0) + Math.min(first.y, second.y) - 24;
  const endX = (box?.x ?? 0) + Math.max(first.x, second.x) + 30;
  const endY = (box?.y ?? 0) + Math.max(first.y, second.y) + 24;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(endX, endY, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator(".multi-selection-summary").getByText("已选择 2 个对象", { exact: true })).toBeVisible();

  await page.locator('input[type="file"][accept*="audio"]').setInputFiles({
    name: "selection.wav",
    mimeType: "audio/wav",
    buffer: silentWav(2),
  });
  await expect(page.getByRole("button", { name: /selection\.wav/ })).toBeVisible({ timeout: 15_000 });
  await page.locator(".play-button").click();
  await expect(page.locator(".play-button")).toHaveText("Ⅱ");
  await viewport.click({ position: { x: box!.width * 0.8, y: box!.height * 0.8 } });
  await expect(page.locator(".play-button")).toHaveText("▶");
  await page.locator(".time-field input").fill("0");
  await page.locator(".time-field input").press("Enter");
  await viewport.focus();

  const eventDepth = 0.65;
  const eventPlacement = groundLaneCoordinatePoint(layout, 2.5, eventDepth);
  await page.getByText("BPM", { exact: true }).click();
  await viewport.click({ position: eventPlacement });
  await expect(page.getByText("事件 1", { exact: true })).toBeVisible();
  const eventMarker = groundBoundaryPoint(layout, 0, eventDepth);
  const eventY = projectTrackPoint(layout, { x: 0, height: 0 }, eventDepth).y;

  await page.keyboard.press("v");
  await viewport.click({ position: first });
  await page.keyboard.down("Control");
  await viewport.click({ position: second });
  await viewport.click({ position: { x: eventMarker.x - 20, y: eventY } });
  await page.keyboard.up("Control");
  await expect(page.locator(".multi-selection-summary").getByText("已选择 3 个对象", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "左右镜像" })).toBeDisabled();

  await page.keyboard.press("Control+c");
  await page.locator(".time-field input").fill("1.500");
  await page.locator(".time-field input").press("Enter");
  await viewport.focus();
  await page.keyboard.press("Control+v");
  await expect(page.getByText("音符 4", { exact: true })).toBeVisible();
  await expect(page.getByText("事件 2", { exact: true })).toBeVisible();
  await expect(page.locator(".multi-selection-summary").getByText("已选择 3 个对象", { exact: true })).toBeVisible();
  await page.keyboard.press("Control+x");
  await expect(page.getByText("音符 2", { exact: true })).toBeVisible();
  await expect(page.getByText("事件 1", { exact: true })).toBeVisible();
});

test("selects a full time range, returns to Select, and retains IDs while scrolling", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "新建工程" }).click();
  await page.getByRole("dialog").getByLabel("工程名").fill("Time Range Selection Test");
  await page.getByRole("dialog").getByRole("button", { name: "创建工程" }).click();

  const viewport = page.getByTestId("perspective-editor");
  await expect(viewport.locator("canvas")).toBeVisible();
  await page.getByLabel("吸附").uncheck();
  const box = await viewport.boundingBox();
  expect(box).not.toBeNull();
  const layout = createPerspectiveLayout(box!.width, box!.height);
  const notePoints = [
    groundLaneCoordinatePoint(layout, 1.5, 0.25),
    groundLaneCoordinatePoint(layout, 2.5, 0.42),
    groundLaneCoordinatePoint(layout, 3.5, 0.60),
    groundLaneCoordinatePoint(layout, 4.5, 0.85),
  ];

  for (const point of notePoints) {
    await page.getByText("Tap", { exact: true }).click();
    await viewport.click({ position: point });
  }
  await page.getByText("BPM", { exact: true }).click();
  await viewport.click({ position: groundLaneCoordinatePoint(layout, 2.5, 0.50) });
  await expect(page.getByText("音符 4", { exact: true })).toBeVisible();
  await expect(page.getByText("事件 1", { exact: true })).toBeVisible();

  const rangeButton = page.locator(".tool-palette .tool-button").nth(1);
  await expect(rangeButton).toHaveText(/范围选择/);
  await rangeButton.click();
  const rangeStart = groundLaneCoordinatePoint(layout, 1.5, 0.18);
  const rangeEnd = groundLaneCoordinatePoint(layout, 5.5, 0.72);
  await viewport.click({ position: rangeStart });
  await expect(viewport).toHaveAttribute("data-time-range-phase", "end");
  await viewport.click({ position: rangeEnd });
  await expect(viewport).toHaveAttribute("data-tool", "select");
  await expect(page.locator(".multi-selection-summary").getByText("已选择 4 个对象", { exact: true })).toBeVisible();

  await viewport.hover();
  for (let index = 0; index < 18; index += 1) await page.mouse.wheel(0, 100);
  await expect(page.locator(".multi-selection-summary").getByText("已选择 4 个对象", { exact: true })).toBeVisible();
  for (let index = 0; index < 18; index += 1) await page.mouse.wheel(0, -100);
  await expect(page.locator(".multi-selection-summary").getByText("已选择 4 个对象", { exact: true })).toBeVisible();

  await rangeButton.click();
  await page.getByLabel("范围起点 (ms)").fill("5000");
  await page.getByLabel("范围终点 (ms)").fill("0");
  await page.getByRole("button", { name: "应用范围" }).click();
  await expect(viewport).toHaveAttribute("data-tool", "select");
  await expect(page.locator(".multi-selection-summary").getByText("已选择 5 个对象", { exact: true })).toBeVisible();

  await page.keyboard.down("Control");
  await viewport.click({ position: notePoints[0] });
  await page.keyboard.up("Control");
  await expect(page.locator(".multi-selection-summary").getByText("已选择 4 个对象", { exact: true })).toBeVisible();
});

test("commits single Inspector drafts once and cancels with Escape", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "新建工程" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("工程名").fill("Inspector Draft Test");
  await dialog.getByRole("button", { name: "创建工程" }).click();

  const title = page.getByText("曲名", { exact: true }).locator("..").locator("input");
  const originalTitle = await title.inputValue();
  await title.fill("draft-only");
  await expect(title).toHaveValue("draft-only");
  await title.press("Escape");
  await expect(title).toHaveValue(originalTitle);
  await title.fill("one-command-title");
  await title.press("Enter");
  await expect(title).toHaveValue("one-command-title");
  await page.keyboard.press("Control+z");
  await expect(title).toHaveValue(originalTitle);

  const viewport = page.getByTestId("perspective-editor");
  await expect(viewport.locator("canvas")).toBeVisible();
  const box = await viewport.boundingBox();
  expect(box).not.toBeNull();
  const layout = createPerspectiveLayout(box!.width, box!.height);
  await page.getByText("Tap", { exact: true }).click();
  await viewport.click({ position: groundLaneCoordinatePoint(layout, 2.5, 0.35) });
  const lane = page.getByText("起始轨道", { exact: true }).locator("..").locator("input");
  const originalLane = await lane.inputValue();
  await lane.fill("99");
  await lane.press("Enter");
  await expect(page.getByRole("alertdialog", { name: "无法修改数值" })).toBeVisible();
  await page.getByRole("button", { name: "知道了" }).click();
  await expect(lane).toHaveValue(originalLane);

  // Single-note lane edits share the batch/drag rule: middle-lane spans stay on lanes 1-4.
  expect(originalLane).toBe("2");
  const span = page.getByText("跨度", { exact: true }).locator("..").locator("input");
  await span.fill("3");
  await span.press("Enter");
  await expect(span).toHaveValue("3");
  await lane.fill("3");
  await lane.press("Enter");
  await expect(lane).toHaveValue("2");
  await expect(page.locator(".status-message")).toHaveText("轨道或跨度超出地面按键范围，未修改");
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await lane.fill("0");
  await lane.press("Enter");
  await expect(lane).toHaveValue("2");
  await expect(span).toHaveValue("3");
});

test("edits Flick and SkyArea coordinates as compact fractions", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "新建工程" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("工程名").fill("Rational Inspector Test");
  await dialog.getByRole("button", { name: "创建工程" }).click();

  const viewport = page.getByTestId("perspective-editor");
  await expect(viewport.locator("canvas")).toBeVisible();
  await page.getByLabel("吸附").uncheck();
  const box = await viewport.boundingBox();
  expect(box).not.toBeNull();
  const layout = createPerspectiveLayout(box!.width, box!.height);

  await page.getByText("SkyArea", { exact: true }).click();
  await viewport.click({ position: skyPoint(layout, 0.5, 0.30) });
  const startCenter = page.getByText("起点中心", { exact: true }).locator("..").locator("input");
  const endWidth = page.getByText("终点宽度", { exact: true }).locator("..").locator("input");
  await expect(startCenter).toHaveValue("1/2");
  await expect(endWidth).toHaveValue("1/4");
  await startCenter.fill("3/8");
  await startCenter.press("Enter");
  await expect(startCenter).toHaveValue("3/8");
  await endWidth.fill("0.2");
  await endWidth.press("Enter");
  await expect(endWidth).toHaveValue("1/5");
  await startCenter.fill("1/0");
  await startCenter.press("Enter");
  await expect(page.getByRole("alertdialog", { name: "无法修改坐标" })).toBeVisible();
  await page.getByRole("button", { name: "知道了" }).click();
  await expect(startCenter).toHaveValue("3/8");

  await page.keyboard.press("Delete");
  await expect(page.getByText("音符 0", { exact: true })).toBeVisible();
  const first = skyPoint(layout, 0.30, 0.42);
  const second = skyPoint(layout, 0.70, 0.62);
  await page.getByText("左 Flick", { exact: true }).click();
  await viewport.click({ position: first });
  await viewport.click({ position: second });
  const center = page.getByText("中心", { exact: true }).locator("..").locator("input");
  const width = page.getByText("宽度", { exact: true }).locator("..").locator("input");
  expect(parseRationalInput(await center.inputValue()).denominator).toBeLessThanOrEqual(128);
  expect(parseRationalInput(await width.inputValue()).denominator).toBeLessThanOrEqual(128);
  await center.fill("5/8");
  await center.press("Enter");
  await expect(center).toHaveValue("5/8");
  await width.fill("0.25");
  await width.press("Enter");
  await expect(width).toHaveValue("1/4");

  await page.keyboard.press("v");
  const selectedSecond = skyPoint(layout, 0.625, 0.62);
  await page.mouse.move(
    (box?.x ?? 0) + Math.min(first.x, selectedSecond.x) - 30,
    (box?.y ?? 0) + Math.min(first.y, selectedSecond.y) - 24,
  );
  await page.mouse.down();
  await page.mouse.move(
    (box?.x ?? 0) + Math.max(first.x, selectedSecond.x) + 30,
    (box?.y ?? 0) + Math.max(first.y, selectedSecond.y) + 24,
    { steps: 6 },
  );
  await page.mouse.up();
  await expect(page.locator(".multi-selection-summary").getByText("已选择 2 个对象", { exact: true }))
    .toBeVisible();
  await expect(page.getByText("FLICK 公共属性", { exact: true })).toBeVisible();
  const commonWidth = page.locator(".multi-selection-inspector .batch-field").filter({ hasText: "宽度" });
  await commonWidth.locator("input").fill("3/16");
  await commonWidth.getByRole("button", { name: "应用" }).click();
  await expect(commonWidth.locator("input")).toHaveValue("3/16");
});

test("shows safe multi-selection Inspector fields with explicit Apply", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "新建工程" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("工程名").fill("Multi Inspector Test");
  await dialog.getByRole("button", { name: "创建工程" }).click();

  const viewport = page.getByTestId("perspective-editor");
  await expect(viewport.locator("canvas")).toBeVisible();
  await page.getByLabel("吸附").uncheck();
  const box = await viewport.boundingBox();
  expect(box).not.toBeNull();
  const layout = createPerspectiveLayout(box!.width, box!.height);
  const first = groundLaneCoordinatePoint(layout, 1.5, 0.30);
  const second = groundLaneCoordinatePoint(layout, 3.5, 0.50);
  await page.getByText("Tap", { exact: true }).click();
  await viewport.click({ position: first });
  await viewport.click({ position: second });
  await page.keyboard.press("v");
  await page.mouse.move((box?.x ?? 0) + Math.min(first.x, second.x) - 24, (box?.y ?? 0) + Math.min(first.y, second.y) - 20);
  await page.mouse.down();
  await page.mouse.move((box?.x ?? 0) + Math.max(first.x, second.x) + 24, (box?.y ?? 0) + Math.max(first.y, second.y) + 20, { steps: 5 });
  await page.mouse.up();

  const summary = page.locator(".multi-selection-summary");
  await expect(summary.getByText("已选择 2 个对象", { exact: true })).toBeVisible();
  await expect(page.getByText("GROUND 公共属性", { exact: true })).toBeVisible();
  const offset = page.locator(".multi-selection-inspector .batch-field").filter({ hasText: "时间偏移 (ms)" });
  const offsetInput = offset.locator("input");
  await offsetInput.fill("100");
  const snapshot = page.waitForEvent("download");
  await offsetInput.press("Control+s");
  await snapshot;
  await expect(offsetInput).toHaveValue("100");
  await expect(offset.getByRole("button", { name: "应用" })).toBeEnabled();
  await page.getByText("整体变换", { exact: true }).click();
  await expect(offsetInput).toHaveValue("100");
  await offset.getByRole("button", { name: "应用" }).click();
  await expect(offsetInput).toHaveValue("0");
  await expect(summary.getByText("已选择 2 个对象", { exact: true })).toBeVisible();

  const laneStart = page.locator(".multi-selection-inspector .batch-field").filter({ hasText: "起始轨道" });
  await laneStart.locator("input").fill("2");
  await laneStart.getByRole("button", { name: "应用" }).click();
  await expect(laneStart.locator("input")).toHaveValue("2");
});

test("advances chart visuals with both silent-clock and synthetic-audio preview", async ({ page }) => {
  await page.setViewportSize({ width: 1_440, height: 900 });
  const hitSoundRequests: string[] = [];
  await page.route("**/key-sounds/**", (route) => {
    hitSoundRequests.push(route.request().url());
    return route.fulfill({
    status: 200,
    contentType: "audio/wav",
    body: silentWav(),
    });
  });
  await page.addInitScript(() => {
    const counter = window as unknown as { hitSoundStarts: number };
    counter.hitSoundStarts = 0;
    const originalStart = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args: Parameters<AudioBufferSourceNode["start"]>) {
      if (this.buffer) counter.hitSoundStarts += 1;
      return originalStart.apply(this, args);
    };
  });
  await page.goto("/");
  await installTauriCsp(page);
  await page.getByRole("button", { name: "新建工程" }).click();
  await page.getByRole("dialog").getByLabel("工程名").fill("Playback Test");
  await page.getByRole("dialog").getByRole("button", { name: "创建工程" }).click();
  await page.getByRole("button", { name: "声音" }).click();
  const volume = page.getByLabel("按键音量");
  await expect(volume).toHaveValue("0.7");
  const timeline = page.getByTestId("timeline-scrubber");
  await expect(timeline).toBeVisible();
  await expect(timeline).toHaveAttribute("data-waveform-levels", "0");
  await expect(timeline.getByText(/导入音频后显示波形/)).toBeVisible();
  await expect(page.getByTestId("perspective-editor").locator("canvas")).toBeVisible();
  const viewport = page.getByTestId("perspective-editor");
  await expect(viewport).toHaveAttribute("data-visible-end-us", /\d+/);
  const surface = viewport.locator("canvas");
  const box = await surface.boundingBox();
  expect(box).not.toBeNull();
  const layout = createPerspectiveLayout(box?.width ?? 800, box?.height ?? 500);
  await page.getByText("Tap", { exact: true }).click();
  await surface.click({ position: groundLaneCoordinatePoint(layout, 2.5, 0.25) });
  await expect(page.getByText("音符 1", { exact: true })).toBeVisible();
  await expect(viewport).toHaveAttribute("data-visible-note-heads", "1");
  const tapTimelineId = await timeline.getAttribute("data-selected-ids");
  await page.getByText("BPM", { exact: true }).click();
  await viewport.click({ position: groundLaneCoordinatePoint(layout, 2.5, 0.55) });
  const tempoTimelineId = await timeline.getAttribute("data-selected-ids");
  expect(tempoTimelineId).not.toBe(tapTimelineId);
  await timeline.getByRole("button", { name: "上一个对象" }).click();
  await expect(timeline).toHaveAttribute("data-selected-ids", tapTimelineId ?? "");
  await timeline.getByRole("button", { name: "上一个对象" }).click();
  await expect(timeline).toHaveAttribute("data-selected-ids", tempoTimelineId ?? "");
  await timeline.getByRole("button", { name: "下一个对象" }).click();
  await expect(timeline).toHaveAttribute("data-selected-ids", tapTimelineId ?? "");
  await page.locator(".time-field input").fill("0");
  await page.locator(".time-field input").press("Enter");
  await page.getByText("右 Flick", { exact: true }).click();
  await viewport.click({ position: skyPoint(layout, 2.5 / 6, 0.25) });
  await expect(viewport).toHaveAttribute("data-visible-note-heads", "2");
  const timelineCanvas = timeline.locator("canvas");
  const hasDirectionalFlickPixel = (direction: "left" | "right") => timelineCanvas.evaluate((element, expectedDirection) => {
    const canvas = element as HTMLCanvasElement;
    const context = canvas.getContext("2d");
    if (!context) return false;
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    for (let index = 0; index < pixels.length; index += 4) {
      const red = pixels[index];
      const green = pixels[index + 1];
      const blue = pixels[index + 2];
      if (expectedDirection === "left" && red > 210 && green > 150 && blue < 150) return true;
      if (expectedDirection === "right" && green > 190 && green > blue + 20 && red > 65 && red < 190) return true;
    }
    return false;
  }, direction);
  await expect.poll(() => hasDirectionalFlickPixel("right")).toBe(true);
  await page.screenshot({ path: "test-results/timeline-ground-sky-overlap-1440x900.png", fullPage: true });
  const flickDirection = page.getByText("方向", { exact: true }).locator("..").locator("select");
  await expect(flickDirection).toHaveValue("right");
  await flickDirection.selectOption("left");
  await expect(flickDirection).toHaveValue("left");
  await expect.poll(() => hasDirectionalFlickPixel("left")).toBe(true);
  await page.screenshot({ path: "test-results/timeline-ground-left-flick-overlap-1440x900.png", fullPage: true });
  await timeline.getByRole("button", { name: "上一个对象" }).click();
  await expect(timeline).toHaveAttribute("data-selected-ids", tapTimelineId ?? "");
  await page.screenshot({ path: "test-results/timeline-ground-sky-overlap-sky-transparent-1440x900.png", fullPage: true });
  await timeline.getByRole("button", { name: "下一个对象" }).click();
  await page.keyboard.press("Delete");
  await expect(viewport).toHaveAttribute("data-visible-note-heads", "1");
  await timeline.getByRole("button", { name: "下一个对象" }).click();
  await expect(timeline).toHaveAttribute("data-selected-ids", tapTimelineId ?? "");
  await page.locator(".time-field input").fill("0");
  await page.locator(".time-field input").press("Enter");
  await page.screenshot({ path: "test-results/timeline-no-audio-1440x900.png", fullPage: true });
  const clock = page.locator(".time-field input");
  await expect(clock).toHaveValue("0.000");
  await expect(page.locator(".time-field span")).toHaveText("s");
  await expect(page.getByTestId("perspective-editor").locator("canvas")).toBeVisible();
  await page.locator(".play-button").click();
  await expect.poll(async () => Number(await clock.inputValue())).toBeGreaterThan(0.05);
  await expect.poll(async () => Number(await viewport.getAttribute("data-visible-note-heads")), {
    timeout: 3_000,
  }).toBe(0);
  await expect.poll(() => page.evaluate(() => (
    window as unknown as { hitSoundStarts: number }
  ).hitSoundStarts)).toBe(1);
  expect(hitSoundRequests.some((url) => url.endsWith("/key-sounds/floor_note_hit.ogg"))).toBe(true);
  const withoutAudioCount = await page.evaluate(() => (
    window as unknown as { hitSoundStarts: number }
  ).hitSoundStarts);
  await page.locator(".play-button").click();
  const paused = Number(await clock.inputValue());
  await page.waitForTimeout(150);
  expect(Math.abs(Number(await clock.inputValue()) - paused)).toBeLessThan(0.02);

  await page.locator('input[type="file"][accept*="audio"]').setInputFiles({
    name: "preview.wav",
    mimeType: "audio/wav",
    buffer: pulsedWav(),
  });
  await expect(page.getByRole("button", { name: /preview\.wav/ })).toBeVisible();
  await expect(timeline).toBeVisible();
  await expect.poll(async () => Number(await timeline.getAttribute("data-waveform-levels"))).toBeGreaterThan(1);
  await expect(timeline).toHaveAttribute("data-marker-mode", "detail");
  await clock.fill("0");
  await clock.press("Enter");
  await page.locator(".play-button").click();
  await expect(page.locator(".play-button")).toHaveText("Ⅱ");
  await clock.fill("1");
  await clock.press("Enter");
  await expect(page.locator(".play-button")).toHaveText("▶");
  await expect(clock).toHaveValue("1.000");
  const timelineSurface = timeline.locator(".timeline-surface");
  const markerSurfaceBox = await timelineSurface.boundingBox();
  expect(markerSurfaceBox).not.toBeNull();
  const selectedBeforeMarkerClick = await timeline.getAttribute("data-selected-ids");
  const selectedTimeUs = Number(await page.getByLabel("时间 (ms)").inputValue()) * 1_000;
  const markerViewStartUs = Number(await timeline.getAttribute("data-view-start-us"));
  const markerViewEndUs = Number(await timeline.getAttribute("data-view-end-us"));
  const markerX = (selectedTimeUs - markerViewStartUs) / (markerViewEndUs - markerViewStartUs)
    * markerSurfaceBox!.width;
  const markerY = Number(await timelineSurface.getAttribute("data-ground-top"))
    + 2.5 * Number(await timelineSurface.getAttribute("data-lane-height"));
  await timelineSurface.click({ position: { x: markerX, y: markerY } });
  await expect(timeline).toHaveAttribute("data-selected-ids", selectedBeforeMarkerClick ?? "");
  expect(Math.abs(Number(await clock.inputValue()) * 1_000_000 - selectedTimeUs)).toBeLessThan(1_000);
  await page.getByRole("button", { name: "声音" }).click();
  await volume.fill("1");
  await expect(volume).toHaveValue("1");
  await clock.fill("0");
  await clock.press("Enter");
  await page.evaluate(() => { (window as unknown as { hitSoundStarts: number }).hitSoundStarts = 0; });
  await page.locator(".play-button").click();
  await expect.poll(() => page.evaluate(() => (
    window as unknown as { hitSoundStarts: number }
  ).hitSoundStarts), { timeout: 3_000 }).toBe(withoutAudioCount + 1);
  expect(await page.evaluate(() => (
    window as unknown as { hitSoundStarts: number }
  ).hitSoundStarts)).toBe(withoutAudioCount + 1);
  await page.locator(".play-button").click();
  await clock.fill("2");
  await clock.press("Enter");
  await clock.fill("-2");
  await clock.press("Enter");
  await clock.fill("0");
  await clock.press("Enter");
  await viewport.hover();
  for (let index = 0; index < 20; index += 1) await page.mouse.wheel(0, -100);
  await clock.fill("0.2");
  await clock.press("Enter");
  await page.locator(".play-button").click();
  await expect.poll(async () => Number(await clock.inputValue())).toBeGreaterThan(0.05);
  const timelineBox = await timelineSurface.boundingBox();
  expect(timelineBox).not.toBeNull();
  const transientTimeUs = 750_000;
  const scrubViewStartUs = Number(await timeline.getAttribute("data-view-start-us"));
  const scrubViewEndUs = Number(await timeline.getAttribute("data-view-end-us"));
  const transientX = (transientTimeUs - scrubViewStartUs) / (scrubViewEndUs - scrubViewStartUs)
    * timelineBox!.width;
  await page.mouse.click(
    timelineBox!.x + transientX,
    timelineBox!.y + 27,
  );
  const scrubbedTime = Number(await clock.inputValue());
  expect(Math.abs(scrubbedTime - 0.75)).toBeLessThan(0.01);
  await page.waitForTimeout(150);
  expect(Math.abs(Number(await clock.inputValue()) - scrubbedTime)).toBeLessThan(0.02);
  await expect(page.locator(".play-button")).toHaveText("▶");

  const viewStartBeforePan = Number(await timeline.getAttribute("data-view-start-us"));
  await timelineSurface.hover({ position: { x: timelineBox!.width / 2, y: 40 } });
  await page.keyboard.down("Space");
  await page.mouse.down();
  await page.mouse.move(
    timelineBox!.x + timelineBox!.width / 2 - 80,
    timelineBox!.y + 40,
    { steps: 4 },
  );
  await page.mouse.up();
  await page.keyboard.up("Space");
  await expect.poll(async () => Number(await timeline.getAttribute("data-view-start-us")))
    .toBeGreaterThan(viewStartBeforePan);
  await expect(page.locator(".play-button")).toHaveText("▶");

  await timeline.getByRole("button", { name: "当前时间居中" }).click();
  const zoomPosition = { x: timelineBox!.width * 0.35, y: 40 };
  await timelineSurface.hover({ position: zoomPosition });
  const wheelZoomStartUs = Number(await timeline.getAttribute("data-view-start-us"));
  const wheelZoomEndUs = Number(await timeline.getAttribute("data-view-end-us"));
  const wheelZoomSpanUs = wheelZoomEndUs - wheelZoomStartUs;
  const wheelAnchorUs = wheelZoomStartUs + wheelZoomSpanUs * (zoomPosition.x / timelineBox!.width);
  await page.mouse.wheel(0, -100);
  await expect.poll(async () => (
    Number(await timeline.getAttribute("data-view-end-us"))
      - Number(await timeline.getAttribute("data-view-start-us"))
  )).toBeLessThan(wheelZoomSpanUs);
  const zoomedStartUs = Number(await timeline.getAttribute("data-view-start-us"));
  const zoomedEndUs = Number(await timeline.getAttribute("data-view-end-us"));
  const zoomedSpanUs = zoomedEndUs - zoomedStartUs;
  expect(Math.abs(
    zoomedStartUs + zoomedSpanUs * (zoomPosition.x / timelineBox!.width) - wheelAnchorUs,
  )).toBeLessThan(2_000);

  await page.keyboard.down("Shift");
  await page.mouse.wheel(0, 100);
  await page.keyboard.up("Shift");
  await expect.poll(async () => (
    Number(await timeline.getAttribute("data-view-end-us"))
      - Number(await timeline.getAttribute("data-view-start-us"))
  )).toBe(zoomedSpanUs);

  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -100);
  await page.keyboard.up("Control");
  await expect.poll(async () => (
    Number(await timeline.getAttribute("data-view-end-us"))
      - Number(await timeline.getAttribute("data-view-start-us"))
  )).toBeLessThan(zoomedSpanUs);

  const zoomButtons = timeline.locator(".timeline-zoom-button");
  await expect(zoomButtons).toHaveCount(2);
  await expect(zoomButtons.first().locator("svg")).toHaveCSS("width", "18px");
  await expect(zoomButtons.first().locator("svg")).toHaveCSS("height", "18px");
  await expect(zoomButtons.first()).toHaveCSS("min-width", "32px");

  const initialSpan = Number(await timeline.getAttribute("data-view-end-us"))
    - Number(await timeline.getAttribute("data-view-start-us"));
  await timeline.getByRole("button", { name: "放大时间轴" }).click();
  await expect.poll(async () => (
    Number(await timeline.getAttribute("data-view-end-us"))
      - Number(await timeline.getAttribute("data-view-start-us"))
  )).toBeLessThan(initialSpan);
  await timeline.getByRole("button", { name: "当前时间居中" }).click();
  await timeline.getByRole("button", { name: "定时工具" }).click();
  await page.getByRole("button", { name: "设为第 1 拍", exact: true }).click();
  await expect.poll(async () => Math.abs(
    Number(await timeline.getAttribute("data-beat-zero-us")) - scrubbedTime * 1_000_000,
  )).toBeLessThan(1_000);

  await clock.fill("0.2");
  await clock.press("Enter");
  await timeline.getByRole("button", { name: "循环播放" }).click();
  await expect(timeline).toHaveAttribute("data-loop-enabled", "true");
  await page.locator(".play-button").click();
  await page.waitForTimeout(1_050);
  expect(Number(await clock.inputValue())).toBeLessThan(0.7);
  await page.locator(".play-button").click();

  await timeline.getByRole("button", { name: "折叠时间轴" }).click();
  await expect(timeline).toHaveAttribute("data-collapsed", "true");
  await expect(page.locator(".editor-center")).toHaveClass(/timeline-collapsed/);
  await timeline.getByRole("button", { name: "展开时间轴" }).click();
  await page.screenshot({ path: "test-results/waveform-timeline-expanded-1440x900.png", fullPage: true });
  await page.setViewportSize({ width: 960, height: 640 });
  await expect(timeline.locator(".timeline-controls button span").first()).toBeVisible();
  expect(await timeline.locator(".timeline-controls").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: "test-results/waveform-timeline-compact-960x640.png", fullPage: true });
  await timeline.getByRole("button", { name: "折叠时间轴" }).click();
  await page.screenshot({ path: "test-results/waveform-timeline-collapsed-960x640.png", fullPage: true });
});

test("supports cancellable hold-to-preview playback", async ({ page }) => {
  await page.goto("/");
  await installTauriCsp(page);
  await page.getByRole("button", { name: "新建工程" }).click();
  await page.getByRole("dialog").getByLabel("工程名").fill("Preview Hold Test");
  await page.getByRole("dialog").getByRole("button", { name: "创建工程" }).click();

  const clock = page.locator(".time-field input");
  const normalPlay = page.locator(".play-button");
  const preview = page.locator(".preview-play-button");
  const timelineClock = page.locator(".timeline-clock");
  await clock.fill("0.200");
  await clock.press("Enter");
  await expect(clock).toHaveValue("0.200");
  await expect(preview).toHaveAccessibleName("长按预览播放");
  await expect(preview).toHaveAttribute("aria-pressed", "false");

  await preview.hover();
  await page.mouse.down();
  await expect(normalPlay).toBeDisabled();
  await page.waitForTimeout(100);
  expect(Number(await clock.inputValue())).toBe(0.2);
  await page.mouse.up();
  await expect(normalPlay).toBeEnabled();
  await expect(preview).toHaveAccessibleName("长按预览播放");
  await expect(clock).toHaveValue("0.200");
  await page.waitForTimeout(100);
  await expect(clock).toHaveValue("0.200");

  await preview.hover();
  await page.mouse.down();
  await expect(preview).toHaveAccessibleName("预览播放中，松开返回起点");
  await expect(normalPlay).toBeDisabled();
  await expect.poll(async () => Number(await clock.inputValue()), { timeout: 2_000 }).toBeGreaterThan(0.22);
  await expect(timelineClock).toHaveClass(/playing/);
  const advanced = Number(await clock.inputValue());
  await page.waitForTimeout(100);
  expect(Number(await clock.inputValue())).toBeGreaterThan(advanced);
  await page.mouse.up();
  await expect(normalPlay).toBeEnabled();
  await expect(normalPlay).toHaveAttribute("aria-label", "播放");
  await expect(preview).toHaveAccessibleName("长按预览播放");
  await expect(timelineClock).not.toHaveClass(/playing/);
  await expect(clock).toHaveValue("0.200");
  await page.waitForTimeout(120);
  await expect(clock).toHaveValue("0.200");

  await normalPlay.click();
  await expect(normalPlay).toHaveAttribute("aria-label", "暂停");
  await expect(preview).toBeDisabled();
  await normalPlay.click();
  await expect(normalPlay).toHaveAttribute("aria-label", "播放");
  await clock.fill("0.200");
  await clock.press("Enter");

  await preview.focus();
  await page.keyboard.down("Enter");
  await expect.poll(async () => Number(await clock.inputValue()), { timeout: 2_000 }).toBeGreaterThan(0.22);
  await expect(normalPlay).toBeDisabled();
  await page.keyboard.up("Enter");
  await expect(normalPlay).toHaveAttribute("aria-label", "播放");
  await expect(clock).toHaveValue("0.200");

  await preview.focus();
  await page.keyboard.down("Space");
  await expect.poll(async () => Number(await clock.inputValue()), { timeout: 2_000 }).toBeGreaterThan(0.22);
  await page.keyboard.up("Space");
  await expect(normalPlay).toHaveAttribute("aria-label", "播放");
  await expect(clock).toHaveValue("0.200");

  await preview.hover();
  await page.mouse.down();
  await expect.poll(async () => Number(await clock.inputValue()), { timeout: 2_000 }).toBeGreaterThan(0.22);
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(normalPlay).toHaveAttribute("aria-label", "播放");
  await expect(clock).toHaveValue("0.200");
  await page.mouse.up();
});

test("persists the device hit-sound volume and supports immediate mute", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "新建工程" }).click();
  await page.getByRole("dialog").getByLabel("工程名").fill("Volume Test");
  await page.getByRole("dialog").getByRole("button", { name: "创建工程" }).click();
  await page.getByRole("button", { name: "声音" }).click();
  const volume = page.getByLabel("按键音量");
  await expect(volume).toHaveValue("0.7");
  await expect(volume.locator("..")).toContainText("70%");

  await volume.fill("0.23");
  await expect(volume.locator("..")).toContainText("23%");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("infalsus-editor.hit-sound-volume"))).toBe("0.23");

  await page.reload();
  await page.getByRole("button", { name: "新建工程" }).click();
  await page.getByRole("dialog").getByLabel("工程名").fill("Volume Reload Test");
  await page.getByRole("dialog").getByRole("button", { name: "创建工程" }).click();
  await page.getByRole("button", { name: "声音" }).click();
  await expect(page.getByLabel("按键音量")).toHaveValue("0.23");
  await page.getByLabel("按键音量").fill("0");
  await expect(page.getByLabel("按键音量").locator("..")).toContainText("0%");
});

test("supports the complete manual audio-to-grid timing toolbar", async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 720 });
  await page.goto("/");
  await page.getByRole("button", { name: "新建工程" }).click();
  await page.getByRole("dialog").getByLabel("工程名").fill("Timing Workflow Test");
  await page.getByRole("dialog").getByRole("button", { name: "创建工程" }).click();

  const timeline = page.getByTestId("timeline-scrubber");
  const timelineControls = timeline.locator(".timeline-controls");
  const tapTempoGroup = page.locator(".timeline-tap-tempo-group");
  const timingTools = page.locator(".timeline-timing-tools");
  await expect(timelineControls).toHaveCSS("height", "38px");
  await expect(timingTools).toBeHidden();
  await timeline.getByRole("button", { name: "定时工具" }).click();
  await expect(page.getByRole("dialog", { name: "属性检查器" })).toBeVisible();
  await expect(tapTempoGroup).toBeVisible();
  await expect(timingTools.getByRole("button", { name: "Tap Tempo", exact: true })).toHaveCount(1);
  expect(await timelineControls.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await expect(timingTools).toBeVisible();
  expect(await timingTools.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.setViewportSize({ width: 1_440, height: 900 });
  await expect(timingTools).toBeVisible();
  await page.locator('input[type="file"][accept*="audio"]').setInputFiles({
    name: "timing-pulses.wav",
    mimeType: "audio/wav",
    buffer: pulsedWav(),
  });
  await expect.poll(async () => Number(await timeline.getAttribute("data-transient-count"))).toBeGreaterThanOrEqual(2);

  await page.locator('input[type="file"][accept=".json,.ifproj.json"]').setInputFiles({
    name: "broken.ifproj.json",
    mimeType: "application/json",
    buffer: Buffer.from("{not valid json", "utf8"),
  });
  await page.getByRole("alertdialog").getByRole("button", { name: "知道了" }).click();
  const playButton = page.locator(".play-button");
  await playButton.click();
  await expect(playButton).toHaveText("Ⅱ");
  await expect(playButton).toHaveText("▶", { timeout: 1_500 });

  await page.getByLabel("波形显示增益").selectOption("8");
  await expect(timeline).toHaveAttribute("data-waveform-gain", "8");
  const clock = page.locator(".time-field input");
  await clock.fill("0");
  await clock.press("Enter");
  await page.getByRole("button", { name: "下一个音频瞬态" }).click();
  expect(Math.abs(Number(await clock.inputValue()) - 0.25)).toBeLessThan(0.04);
  await expect(page.getByRole("button", { name: "上一个音频瞬态" })).toBeDisabled();

  const tapButton = tapTempoGroup.getByRole("button", { name: "Tap Tempo", exact: true });
  const resetTapButton = tapTempoGroup.getByRole("button", { name: "重置", exact: true });
  const currentBpmInput = page.getByLabel("当前 BPM");
  const initialBpm = await currentBpmInput.inputValue();
  await currentBpmInput.fill("135");
  await currentBpmInput.press("Escape");
  await expect(currentBpmInput).toHaveValue(initialBpm);
  await tapButton.click();
  await page.waitForTimeout(500);
  await tapButton.click();
  let estimateText = await page.getByLabel("Tap Tempo 估算").textContent();
  expect(estimateText).toMatch(/\d+\.\d{2} BPM/);
  await resetTapButton.click();
  await expect(page.getByLabel("Tap Tempo 估算")).toHaveText("— BPM");
  await tapButton.click();
  await page.waitForTimeout(500);
  await tapButton.click();
  estimateText = await page.getByLabel("Tap Tempo 估算").textContent();
  expect(estimateText).toMatch(/\d+\.\d{2} BPM/);
  const estimatedBpm = Number(estimateText?.split(" ")[0]);
  await tapTempoGroup.getByRole("button", { name: "应用", exact: true }).click();
  await expect(page.getByLabel("当前 BPM")).toHaveValue(estimatedBpm.toFixed(2));
  await timingTools.getByRole("button", { name: "+0.01", exact: true }).click();
  await expect(page.getByLabel("当前 BPM")).toHaveValue((estimatedBpm + 0.01).toFixed(2));
  await page.keyboard.press("Control+Z");
  await expect(page.getByLabel("当前 BPM")).toHaveValue(estimatedBpm.toFixed(2));

  await timingTools.getByRole("button", { name: "设为第 1 拍", exact: true }).click();
  const alignedBeatZero = Number(await timeline.getAttribute("data-beat-zero-us"));
  await timingTools.getByRole("button", { name: "+1 ms", exact: true }).click();
  await expect(timeline).toHaveAttribute("data-beat-zero-us", String(alignedBeatZero + 1_000));
  await timingTools.getByRole("button", { name: "插入变化", exact: true }).click();
  await expect(page.locator(".note-chip.event")).toHaveText("TEMPO");

  const eventFocus = page.getByRole("group", { name: "BPM 和流速事件聚焦" });
  await eventFocus.getByRole("button", { name: "仅流速", exact: true }).click();
  await expect(timeline).toHaveAttribute("data-control-event-focus", "scroll-speed");
  await expect(page.getByTestId("perspective-editor")).toHaveAttribute("data-control-event-focus", "scroll-speed");
  await expect(page.getByTestId("perspective-editor")).toHaveAttribute("data-visible-control-events", "0");
  await eventFocus.getByRole("button", { name: "全部事件", exact: true }).click();

  await timingTools.getByRole("button", { name: "节拍器", exact: true }).click();
  await expect(timingTools.getByRole("button", { name: "节拍器", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByLabel("节拍器音量").fill("0.23");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("infalsus-editor.metronome-volume"))).toBe("0.23");

  await page.getByRole("button", { name: "＋ 添加难度" }).click();
  const difficultyDialog = page.getByRole("dialog");
  await difficultyDialog.getByRole("combobox").selectOption("ultimate");
  await difficultyDialog.getByRole("button", { name: "添加难度", exact: true }).click();
  await expect(page.getByLabel("Tap Tempo 估算")).toHaveText("— BPM");
  await expect(timingTools.getByRole("button", { name: "节拍器", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("波形显示增益")).toHaveValue("8");
  await expect(page.getByLabel("节拍器音量")).toHaveValue("0.23");

  await timeline.getByRole("button", { name: "定时工具" }).click();
  await expect(timingTools).toBeHidden();
  await expect(tapTempoGroup).toBeHidden();
  await expect(page.locator(".editor-center")).toHaveClass(/timing-closed/);
  await page.getByRole("button", { name: "定时", exact: true }).click();
  await expect(tapTempoGroup).toBeVisible();
});

test("imports a jacket filename without embedding image bytes in portable projects", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "新建工程" }).click();
  await page.getByRole("dialog").getByLabel("工程名").fill("Jacket Test");
  await page.getByRole("dialog").getByRole("button", { name: "创建工程" }).click();
  await expect(page.getByRole("button", { name: "打开", exact: true })).toHaveCount(0);

  const jacketInput = page.locator('input[type="file"][accept*="image/png"]');
  await jacketInput.setInputFiles({
    name: "synthetic-jacket.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    ),
  });
  await expect(page.getByRole("button", { name: /synthetic-jacket\.png/ })).toBeVisible();

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: /^保存/ }).click();
  const download = await downloadPromise;
  const projectPath = await download.path();
  expect(projectPath).not.toBeNull();
  const text = await readFile(projectPath!, "utf8");
  const portable = JSON.parse(text);
  expect(portable.manifest.assets.jacket).toBe("synthetic-jacket.png");
  expect(text).not.toContain("data:image");
  expect(text).not.toContain("iVBORw0KGgo");

  await page.locator('input[type="file"][accept=".json,.ifproj.json"]').setInputFiles(projectPath!);
  await expect(page.getByRole("button", { name: /重新选择曲绘：synthetic-jacket\.png/ })).toBeVisible();

  await jacketInput.setInputFiles({
    name: "animated.gif",
    mimeType: "image/gif",
    buffer: Buffer.from("GIF89a", "ascii"),
  });
  await expect(page.getByRole("alertdialog")).toContainText("PNG、JPEG 或 WebP");
});

test("replaces same-name audio and commits a jacket import after pausing playback", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "新建工程" }).click();
  await page.getByRole("dialog").getByLabel("工程名").fill("Resource Transaction Test");
  await page.getByRole("dialog").getByRole("button", { name: "创建工程" }).click();

  const audioInput = page.locator('input[type="file"][accept*="audio"]');
  const loadedStatus = "音频已载入；便携工程不会嵌入资源文件";
  await audioInput.setInputFiles({
    name: "replace.wav",
    mimeType: "audio/wav",
    buffer: silentWav(1),
  });
  await expect(page.locator(".statusbar")).toContainText(loadedStatus);

  await audioInput.setInputFiles({
    name: "replace.wav",
    mimeType: "audio/wav",
    buffer: silentWav(3),
  });
  await expect.poll(() => page.locator(".statusbar").textContent()).toContain(loadedStatus);
  await expect(page.locator(".statusbar")).not.toContainText("正在解码音频…");

  await page.getByRole("button", { name: "播放", exact: true }).click();
  await expect(page.getByRole("button", { name: "暂停", exact: true })).toBeVisible();
  const jacketInput = page.locator('input[type="file"][accept*="image/png"]');
  await jacketInput.setInputFiles({
    name: "during-playback.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    ),
  });
  await expect(page.getByRole("button", { name: "播放", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /during-playback\.png/ })).toBeVisible();

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: /^保存/ }).click();
  const download = await downloadPromise;
  const projectPath = await download.path();
  expect(projectPath).not.toBeNull();
  const text = await readFile(projectPath!, "utf8");
  const portable = JSON.parse(text);
  expect(portable.manifest.assets).toEqual({
    audio: "replace.wav",
    jacket: "during-playback.png",
  });
  expect(text).not.toContain("iVBORw0KGgo");
});

test("highlights selected surfaces and keeps adjacent ground edges visible", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "新建工程" }).click();
  await page.getByRole("dialog").getByLabel("工程名").fill("Surface Highlight Test");
  await page.getByRole("dialog").getByRole("button", { name: "创建工程" }).click();

  const viewport = page.getByTestId("perspective-editor");
  await expect(viewport.locator("canvas")).toBeVisible();
  const groundGridToggle = page.getByRole("button", { name: "GROUND 网格" });
  const skyGridToggle = page.getByRole("button", { name: "SKY 网格" });
  await skyGridToggle.click();
  await page.getByLabel("吸附").uncheck();
  const box = await viewport.boundingBox();
  expect(box).not.toBeNull();
  const layout = createPerspectiveLayout(box?.width ?? 800, box?.height ?? 500);
  const singleGround = groundLaneCoordinatePoint(layout, 1.5, 0.42);
  const adjacentGround = groundLaneCoordinatePoint(layout, 2.5, 0.42);
  const skyNote = skyPoint(layout, 0.5, 0.08);

  await page.getByText("Tap", { exact: true }).click();
  await viewport.click({ position: singleGround });
  await expect(viewport).toHaveAttribute("data-highlighted-layers", "ground");

  await page.getByText("Hold", { exact: true }).click();
  await viewport.click({ position: adjacentGround });
  await expect(viewport).toHaveAttribute("data-highlighted-layers", "ground");
  const span = page.getByText("跨度", { exact: true }).locator("..").locator("input");
  await span.fill("2");
  await expect(span).toHaveValue("2");

  await page.getByText("左 Flick", { exact: true }).click();
  await viewport.click({ position: skyNote });
  await expect(viewport).toHaveAttribute("data-highlighted-layers", "sky");

  await skyGridToggle.click();
  await expect(viewport).toHaveAttribute("data-highlighted-layers", "ground");
  await groundGridToggle.click();
  await expect(viewport).toHaveAttribute("data-highlighted-layers", "sky");
  await groundGridToggle.click();
  await skyGridToggle.click();
  await expect(viewport).toHaveAttribute("data-highlighted-layers", "sky");

  await viewport.focus();
  await page.keyboard.press("v");
  await viewport.click({ position: singleGround });
  await page.keyboard.down("Control");
  await viewport.click({ position: skyNote });
  await page.keyboard.up("Control");
  await expect(viewport).toHaveAttribute("data-highlighted-layers", "ground,sky");
  await page.screenshot({ path: "test-results/selection-surfaces-ground-edges.png", fullPage: true });

  await page.getByText("BPM", { exact: true }).click();
  await viewport.click({ position: groundLaneCoordinatePoint(layout, 4.5, 0.62) });
  await expect(viewport).toHaveAttribute("data-highlighted-layers", "");
});

test("controls the GROUND and SKY subdivision grids independently", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "新建工程" }).click();
  await page.getByRole("dialog").getByLabel("工程名").fill("Grid Toggle Test");
  await page.getByRole("dialog").getByRole("button", { name: "创建工程" }).click();

  const viewport = page.getByTestId("perspective-editor");
  await expect(viewport.locator("canvas")).toBeVisible();
  const groundGridToggle = page.getByRole("button", { name: "GROUND 网格" });
  const skyGridToggle = page.getByRole("button", { name: "SKY 网格" });
  await expect(groundGridToggle).toHaveAttribute("aria-pressed", "true");
  await expect(skyGridToggle).toHaveAttribute("aria-pressed", "false");
  await expect(viewport).toHaveAttribute("data-ground-grid-visible", "true");
  await expect(viewport).toHaveAttribute("data-sky-grid-visible", "false");
  await expect(viewport).toHaveAttribute("data-highlighted-layers", "ground");

  await groundGridToggle.click();
  await expect(viewport).toHaveAttribute("data-ground-grid-visible", "false");
  await expect(viewport).toHaveAttribute("data-sky-grid-visible", "false");
  await expect(viewport).toHaveAttribute("data-highlighted-layers", "");
  await expect(viewport.locator("canvas")).toBeVisible();

  await skyGridToggle.click();
  await expect(viewport).toHaveAttribute("data-ground-grid-visible", "false");
  await expect(viewport).toHaveAttribute("data-sky-grid-visible", "true");
  await expect(viewport).toHaveAttribute("data-highlighted-layers", "sky");

  await groundGridToggle.click();
  await expect(viewport).toHaveAttribute("data-ground-grid-visible", "true");
  await expect(viewport).toHaveAttribute("data-sky-grid-visible", "true");
  await expect(viewport).toHaveAttribute("data-highlighted-layers", "");

  await skyGridToggle.click();
  await expect(viewport).toHaveAttribute("data-ground-grid-visible", "true");
  await expect(viewport).toHaveAttribute("data-sky-grid-visible", "false");
  await expect(viewport).toHaveAttribute("data-highlighted-layers", "ground");
});
