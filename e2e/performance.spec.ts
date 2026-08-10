import { expect, test, type Page } from "@playwright/test";

interface PerformanceMetric {
  count: number;
  totalDuration: number;
  maxDuration: number;
  durations: number[];
}

type PerformanceSnapshot = Record<string, PerformanceMetric>;

function silentWav(durationSeconds = 10, sampleRate = 8_000): Buffer {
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

function denseNativeChart(): string {
  return [
    "chart(235,4)",
    ...Array.from({ length: 549 }, (_, index) => (
      `tap(${2_047 + index * 100},1,${index % 6})`
    )),
    ...Array.from({ length: 11 }, (_, index) => (
      `bpm(${4_090 + index * 1_000},${235 + index},4)`
    )),
  ].join("\n");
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
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * ratio))];
}

test("isolates playback renders and keeps continuous-follow Canvas work in budget", async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto("/?profile=1");
  await page.getByRole("button", { name: "导入原生谱面" }).click();
  await page.locator('input[type="file"][accept=".spc,.txt,text/plain"]').setInputFiles({
    name: "Performance Probe.spc",
    mimeType: "text/plain",
    buffer: Buffer.from(denseNativeChart(), "utf8"),
  });
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "导入并创建工程" }).click();
  await expect(page.getByTestId("perspective-editor").locator("canvas")).toBeVisible();
  await expect(page.getByText("549 notes", { exact: true })).toBeVisible();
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
  await page.waitForTimeout(100);
  await resetPerformanceMetrics(page);
  await page.waitForTimeout(500);
  const continuousFollow = await performanceMetrics(page);

  const canvas = continuousFollow["timeline-canvas"];
  const canvasP95 = percentile(canvas?.durations ?? [], 0.95);
  const canvasMillisecondsPerSecond = (canvas?.totalDuration ?? 0) / 0.5;
  await test.info().attach("performance-metrics", {
    body: Buffer.from(JSON.stringify({
      ordinaryPlayback,
      continuousFollow,
      canvasP95,
      canvasMillisecondsPerSecond,
    }, null, 2)),
    contentType: "application/json",
  });
  expect(canvas?.count ?? 0).toBeGreaterThan(5);
  expect(canvasP95).toBeLessThan(8);
  expect(canvasMillisecondsPerSecond).toBeLessThan(250);
  expect(continuousFollow.inspector?.count ?? 0).toBe(0);
  expect(continuousFollow["toolbar-static"]?.count ?? 0).toBe(0);
  expect(continuousFollow["project-operations"]?.count ?? 0).toBe(0);
  await page.locator(".play-button").click();
});
