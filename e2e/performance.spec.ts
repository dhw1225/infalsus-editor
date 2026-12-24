import { expect, test, type Page } from "@playwright/test";
import { waitForSceneReady } from "./helpers/scene-ready";

interface PerformanceMetric {
  count: number;
  totalDuration: number;
  maxDuration: number;
  durations: number[];
}

type PerformanceSnapshot = Record<string, PerformanceMetric>;

const STRESS_NOTE_COUNT = 10_000;
const VISIBLE_INDEX_NOTE_BUDGET = 512;
const SCENE_NODE_BUDGET = 768;
const PERFORMANCE_SAMPLE_COUNT = 120;

test.use({
  launchOptions: {
    args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  },
});

function silentWav(durationSeconds = 20, sampleRate = 8_000): Buffer {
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

function denseNativeChart(noteCount = STRESS_NOTE_COUNT): string {
  return [
    "chart(235,4)",
    ...Array.from({ length: noteCount }, (_, index) => (
      `tap(${2_047 + index * 10},1,${index % 6})`
    )),
    ...Array.from({ length: 11 }, (_, index) => (
      `bpm(${4_090 + index * 1_000},${235 + index},4)`
    )),
  ].join("\n");
}

async function importDenseChart(page: Page, noteCount: number, name: string) {
  await page.getByRole("button", { name: "导入原生谱面" }).click();
  await page.locator('input[type="file"][accept=".spc,.txt,text/plain"]').setInputFiles({
    name: `${name}.spc`,
    mimeType: "text/plain",
    buffer: Buffer.from(denseNativeChart(noteCount), "utf8"),
  });
  await page.getByRole("dialog").getByRole("button", { name: "导入并创建工程" }).click();
  const viewport = page.getByTestId("perspective-editor");
  await expect(viewport.locator("canvas")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(`音符 ${noteCount}`, { exact: true })).toBeVisible({ timeout: 15_000 });
  await waitForSceneReady(viewport);
  return viewport;
}

async function sceneResourceSnapshot(page: Page) {
  const viewport = page.getByTestId("perspective-editor");
  return viewport.evaluate((element) => ({
    filters: Number(element.getAttribute("data-filter-count")),
    meshes: Number(element.getAttribute("data-surface-mesh-count")),
    nodes: Number(element.getAttribute("data-scene-node-count")),
    renderTextures: Number(element.getAttribute("data-managed-render-texture-count")),
    textures: Number(element.getAttribute("data-managed-texture-count")),
  }));
}

async function resetPerformanceMetrics(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as unknown as { __INFALSUS_PERFORMANCE__: PerformanceSnapshot })
      .__INFALSUS_PERFORMANCE__ = {};
  });
}

async function performanceMetrics(page: Page): Promise<PerformanceSnapshot> {
  return page.evaluate(() => (
    (window as unknown as { __INFALSUS_PERFORMANCE__?: PerformanceSnapshot })
      .__INFALSUS_PERFORMANCE__ ?? {}
  ));
}

function percentile(values: readonly number[], ratio: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * ratio) - 1))];
}

function ratioAbove(values: readonly number[], threshold: number): number {
  if (values.length === 0) return 0;
  return values.filter((value) => value > threshold).length / values.length;
}

test("isolates playback renders and keeps a windowed 10k scene in budget", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("/?profile=1");
  await importDenseChart(page, STRESS_NOTE_COUNT, "Performance Probe");
  await page.locator('input[type="file"][accept*="audio"]').setInputFiles({
    name: "performance.wav",
    mimeType: "audio/wav",
    buffer: silentWav(),
  });
  await expect(page.getByRole("button", { name: /performance\.wav/ })).toBeVisible();

  const clock = page.locator(".time-field input");
  await page.locator(".play-button").click();
  await expect.poll(async () => Number(await clock.inputValue())).toBeGreaterThan(0.05);
  await resetPerformanceMetrics(page);
  await page.waitForTimeout(400);
  const ordinaryPlayback = await performanceMetrics(page);
  console.log(`10k playback · 400 ms · ${ordinaryPlayback["perspective-editor"]?.count ?? 0} scene commits · `
    + `${ordinaryPlayback["timeline-playhead"]?.count ?? 0} playhead commits · `
    + `${ordinaryPlayback["time-readout"]?.count ?? 0} time readouts · `
    + `scene max ${(ordinaryPlayback["perspective-scene"]?.maxDuration ?? 0).toFixed(2)} ms · `
    + `render max ${(ordinaryPlayback["perspective-render"]?.maxDuration ?? 0).toFixed(2)} ms`);

  expect(ordinaryPlayback["perspective-editor"]?.count ?? 0).toBeGreaterThan(5);
  expect(ordinaryPlayback["timeline-playhead"]?.count ?? 0).toBeGreaterThan(5);
  expect(ordinaryPlayback["time-readout"]?.count ?? 0).toBeGreaterThan(5);
  expect(ordinaryPlayback.inspector?.count ?? 0).toBe(0);
  expect(ordinaryPlayback["toolbar-static"]?.count ?? 0).toBe(0);
  expect(ordinaryPlayback["project-operations"]?.count ?? 0).toBe(0);
  expect(ordinaryPlayback["timeline-canvas"]?.count ?? 0).toBe(0);
  await page.locator(".play-button").click();

  await clock.fill("5.000");
  const timeline = page.getByTestId("timeline-scrubber");
  for (let zoom = 0; zoom < 12; zoom += 1) {
    await timeline.getByRole("button", { name: "放大时间轴" }).click();
  }
  await timeline.getByRole("button", { name: "当前时间居中" }).click();
  const viewStartUs = Number(await timeline.getAttribute("data-view-start-us"));
  const viewEndUs = Number(await timeline.getAttribute("data-view-end-us"));
  const followStartUs = Math.round(viewStartUs + (viewEndUs - viewStartUs) * 0.82);
  await clock.fill((followStartUs / 1_000_000).toFixed(3));
  await page.locator(".play-button").click();
  await page.waitForTimeout(250);
  await resetPerformanceMetrics(page);
  const sampleStartedAt = Date.now();
  await expect.poll(async () => (
    (await performanceMetrics(page))["perspective-scene"]?.count ?? 0
  // Keep the statistical sample size fixed. SwiftShader's presentation rate
  // can drop after a long 1440x900 suite even when measured scene work stays
  // inside budget, so the collection window is not itself a frame-rate gate.
  ), { timeout: 12_000 }).toBeGreaterThanOrEqual(PERFORMANCE_SAMPLE_COUNT);
  const sampleDurationSeconds = Math.max(0.001, (Date.now() - sampleStartedAt) / 1_000);
  const continuousFollow = await performanceMetrics(page);

  const canvas = continuousFollow["timeline-canvas"];
  const scene = continuousFollow["perspective-scene"];
  const render = continuousFollow["perspective-render"];
  const canvasP95 = percentile(canvas?.durations ?? [], 0.95);
  const sceneP95 = percentile(scene?.durations ?? [], 0.95);
  const sceneAbove20Ratio = ratioAbove(scene?.durations ?? [], 20);
  const canvasMillisecondsPerSecond = (canvas?.totalDuration ?? 0) / sampleDurationSeconds;
  const viewport = page.getByTestId("perspective-editor");
  const visibleIndexNotes = Number(await viewport.getAttribute("data-visible-index-notes"));
  const sceneNodeCountAttribute = await viewport.getAttribute("data-scene-node-count");
  expect(sceneNodeCountAttribute).not.toBeNull();
  const sceneNodeCount = Number(sceneNodeCountAttribute);
  const renderP95 = percentile(render?.durations ?? [], 0.95);
  // The default terminal reporter does not display JSON attachments.
  console.log(`10k follow · ${scene?.count} frames · scene ${sceneP95.toFixed(2)} ms P95 · `
    + `render ${renderP95.toFixed(2)} ms P95 · timeline ${canvasP95.toFixed(2)} ms P95 `
    + `(${canvasMillisecondsPerSecond.toFixed(1)} ms/s) · ${visibleIndexNotes} indexed notes · ${sceneNodeCount} nodes`);
  await test.info().attach("performance-metrics", {
    body: Buffer.from(JSON.stringify({
      ordinaryPlayback,
      continuousFollow,
      canvasP95,
      canvasMillisecondsPerSecond,
      sampleDurationSeconds,
      sceneP95,
      sceneAbove20Ratio,
      visibleIndexNotes,
      sceneNodeCount,
      renderP95,
    }, null, 2)),
    contentType: "application/json",
  });
  expect(canvas?.count ?? 0).toBeGreaterThan(5);
  expect(canvasP95).toBeLessThan(8);
  expect(canvasMillisecondsPerSecond).toBeLessThan(250);
  expect(scene?.count ?? 0).toBeGreaterThanOrEqual(PERFORMANCE_SAMPLE_COUNT);
  expect(sceneP95).toBeLessThan(8);
  expect(sceneAbove20Ratio).toBeLessThan(0.01);
  expect(scene?.maxDuration ?? Number.POSITIVE_INFINITY).toBeLessThan(50);
  expect(render?.count ?? 0).toBeGreaterThanOrEqual(PERFORMANCE_SAMPLE_COUNT);
  expect(render?.maxDuration ?? Number.POSITIVE_INFINITY).toBeLessThan(50);
  expect(visibleIndexNotes).toBeGreaterThan(0);
  expect(visibleIndexNotes).toBeLessThanOrEqual(VISIBLE_INDEX_NOTE_BUDGET);
  expect(Number.isFinite(sceneNodeCount)).toBe(true);
  expect(sceneNodeCount).toBeGreaterThan(0);
  expect(sceneNodeCount).toBeLessThanOrEqual(SCENE_NODE_BUDGET);
  expect(continuousFollow.inspector?.count ?? 0).toBe(0);
  expect(continuousFollow["toolbar-static"]?.count ?? 0).toBe(0);
  expect(continuousFollow["project-operations"]?.count ?? 0).toBe(0);
  await page.locator(".play-button").click();
});

test("bounds scene resources across 1k and 30k charts, seeks, resize, and project switch", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("/?profile=1");
  let viewport = await importDenseChart(page, 1_000, "One Thousand Probe");
  const oneThousandClock = page.locator(".time-field input");
  await oneThousandClock.fill("5.000");
  await oneThousandClock.press("Enter");
  await waitForSceneReady(viewport);
  const oneThousand = await sceneResourceSnapshot(page);
  expect(oneThousand.nodes).toBeGreaterThan(0);
  expect(oneThousand.nodes).toBeLessThanOrEqual(SCENE_NODE_BUDGET);

  await page.evaluate(() => localStorage.clear());
  await page.goto("/?profile=1");
  viewport = await importDenseChart(page, 30_000, "Thirty Thousand Probe");
  const samples = [await sceneResourceSnapshot(page)];
  const clock = page.locator(".time-field input");
  for (const seconds of [0.5, 12.5, 48.25, 96.75, 4.0, 150.0]) {
    await clock.fill(seconds.toFixed(3));
    await clock.press("Enter");
    await waitForSceneReady(viewport);
    samples.push(await sceneResourceSnapshot(page));
  }
  await page.setViewportSize({ width: 960, height: 640 });
  await waitForSceneReady(viewport);
  samples.push(await sceneResourceSnapshot(page));
  await page.setViewportSize({ width: 1_440, height: 900 });
  await waitForSceneReady(viewport);
  samples.push(await sceneResourceSnapshot(page));

  for (const sample of samples) {
    expect(sample.filters).toBe(samples[0].filters);
    expect(sample.meshes).toBe(samples[0].meshes);
    expect(sample.renderTextures).toBe(0);
    expect(sample.textures).toBe(0);
    expect(sample.nodes).toBeLessThanOrEqual(SCENE_NODE_BUDGET);
  }

  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "工程菜单", exact: true }).click();
  await page.getByRole("button", { name: "新建", exact: true }).click();
  const projectDialog = page.getByRole("dialog");
  await projectDialog.getByLabel("工程名").fill("Resource Switch Probe");
  await projectDialog.getByRole("button", { name: "创建工程" }).click();
  viewport = page.getByTestId("perspective-editor");
  await waitForSceneReady(viewport);
  const switched = await sceneResourceSnapshot(page);
  console.log(`Scene nodes · 1k ${oneThousand.nodes} · 30k peak ${Math.max(...samples.map((sample) => sample.nodes))} · after switch ${switched.nodes}`);
  await expect(viewport).toHaveAttribute("data-visible-note-heads", "0");
  expect(switched.nodes).toBeLessThanOrEqual(SCENE_NODE_BUDGET);
  expect(switched.filters).toBe(samples[0].filters);
  expect(switched.meshes).toBe(samples[0].meshes);
});
