import { expect, test } from "@playwright/test";
import { distribution, report, stressChart } from "../tests/helpers/playtestStress";
import { button, imports, openSetup, seedPreferences } from "./helpers/playtest";
import { FRAME_COUNT, PACKETS_PER_FRAME, openStressChart, sampleInputs, warm } from "./helpers/playtest-load";
import { memoryProfile, resources, watchAutosaves, watchWebGL } from "./helpers/playtest-resources";

const NODE_BUDGET = 768;
const VISIBLE_BUDGET = 512;

test.use({
  launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] },
});
test.setTimeout(90_000);

test("scrubs a 30k mixed chart without reindexing the song or compiling a run on pointermove", async ({ page, browser }) => {
  const autosave = await watchAutosaves(page);
  await seedPreferences(page);
  await imports(page, stressChart(30_000, "mixed"), "Scrub stress", "/?profile=1");
  await openSetup(page);
  await expect(page.locator(".pt-shell")).toHaveAttribute("data-backend", "webgl");
  const before = await autosave();
  const a = page.getByRole("slider", { name: "练习起点", exact: true });
  const rail = (await page.locator(".pt-rail").boundingBox())!;
  await a.hover();
  await page.mouse.down();
  await page.mouse.move(rail.x + 20, rail.y + 8, { steps: 4 });
  const build = await page.evaluate(() => {
    const metrics = window.__INFALSUS_PERFORMANCE__!;
    window.__INFALSUS_PERFORMANCE__ = {};
    return { map: metrics["playtest-map-ms"].durations, stops: metrics["playtest-stops-ms"].durations };
  });
  await page.mouse.move(rail.x + rail.width - 20, rail.y + 16, { steps: 75 });
  await page.mouse.move(rail.x + rail.width * .35, rail.y + 20, { steps: 45 });
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  const metrics = await page.evaluate(() => window.__INFALSUS_PERFORMANCE__!);
  await page.mouse.up();
  const time = await a.getAttribute("aria-valuenow");
  await expect(page.locator(".pt-field")).toHaveAttribute("data-preview-us", time!);
  expect(Number(time)).toBeGreaterThan(100_000_000);
  expect(await autosave()).toEqual(before);
  const summary = Object.fromEntries(Object.entries(metrics).map(([name, metric]) => [name, distribution(metric.durations)]));
  report("Scrub 30k", { chromium: browser.version(), ...build, summary });
  for (const key of ["map", "stops", "warnings", "compile"]) expect(metrics["playtest-" + key + "-ms"]).toBeUndefined();
  const scene = summary["playtest-scene-ms"];
  expect(scene.n).toBeGreaterThan(20);
  expect(summary["playtest-render-ms"].n).toBe(scene.n);
  expect(summary["playtest-visible-count"].max).toBeLessThanOrEqual(VISIBLE_BUDGET);
  expect(scene.p95).toBeLessThan(8);
});

test("profiles 10k manual play with a real audio clock and synthetic DOM bursts", async ({ page, browser }) => {
  await seedPreferences(page, { prerollUs: 0 });
  await openStressChart(page, 10_000);
  const capture = await sampleInputs(page);
  await page.keyboard.press("Escape");
  const { metrics, compile, warmCommits, maxNodes, frameTimes, elapsedMs, laneChanges, cursorChanges, judged } = capture;
  const info = { chromium: browser.version(), viewport: page.viewportSize(), ...capture };
  await test.info().attach("playtest-samples", {
    contentType: "application/json", body: Buffer.from(JSON.stringify(info)),
  });
  const summary = Object.fromEntries(Object.entries(metrics).map(([name, metric]) => [name, distribution(metric.durations)]));
  report("Playtest 10k", {
    chromium: browser.version(), viewport: info.viewport, dpr: capture.dpr, compile, elapsedMs, judged, maxNodes,
    laneChanges, cursorChanges, frameMs: distribution(frameTimes),
    revisions: metrics["playtest-revisions-count"]?.totalDuration ?? 0,
    commits: metrics["playtest-react"]?.count ?? 0, summary,
  });
  expect(compile).toHaveLength(1);
  expect(warmCommits).toBeGreaterThan(0);
  expect(metrics["playtest-react"]?.count ?? 0).toBe(0);
  expect(judged).toBeGreaterThan(100);
  expect(laneChanges).toBeGreaterThan(0);
  expect(cursorChanges).toBeGreaterThan(0);
  expect(maxNodes).toBeGreaterThan(0);
  expect(maxNodes).toBeLessThanOrEqual(NODE_BUDGET);
  expect(summary["playtest-visible-count"].max).toBeGreaterThan(0);
  expect(summary["playtest-visible-count"].max).toBeLessThanOrEqual(VISIBLE_BUDGET);
  const scene = summary["playtest-scene-ms"];
  const render = summary["playtest-render-ms"];
  const hud = summary["playtest-hud-ms"];
  expect(scene.n).toBeGreaterThanOrEqual(FRAME_COUNT);
  expect(render.n).toBe(scene.n);
  expect(hud.n).toBe(scene.n);
  expect(scene.p95).toBeLessThan(8);
  expect(metrics["playtest-scene-ms"].durations.filter((ms) => ms > 20).length / scene.n).toBeLessThan(0.01);
  expect(scene.max).toBeLessThan(50);
  expect(render.max).toBeLessThan(50);
  expect(hud.p95).toBeLessThan(1);
  expect(summary["playtest-update-ms"].p95).toBeLessThan(2);
  expect(summary["playtest-key-ms"].n).toBe(frameTimes.length);
  expect(summary["playtest-key-to-draw-ms"].n).toBeGreaterThan(5);
  expect(summary["playtest-pointer-batch-ms"].n).toBe(frameTimes.length * PACKETS_PER_FRAME);
  expect(summary["playtest-pointer-to-draw-ms"].n).toBeGreaterThan(5);
  expect(summary["playtest-pending-count"].n).toBe(frameTimes.length * (1 + PACKETS_PER_FRAME));
  expect(summary["playtest-pending-count"].max).toBeLessThanOrEqual(2 * PACKETS_PER_FRAME + 2);
});

test("bounds playtest WebGL resources and retained heap across 1k, 30k and five retries", async ({ page, browser }) => {
  const cdp = await page.context().newCDPSession(page);
  const autosave = await watchAutosaves(page);
  await watchWebGL(page);
  await seedPreferences(page, { mode: "auto", prerollUs: 0 });
  await openStressChart(page, 1_000);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeVisible();
  const small = await resources(page, cdp);
  await button(page, "返回编辑器").click();
  await expect(page.getByTestId("perspective-editor")).toHaveAttribute("data-scene-ready", "true");
  await page.evaluate(() => localStorage.clear());
  await openStressChart(page, 30_000);
  const prior = await autosave();
  const memory = await memoryProfile(page, cdp);
  const samples = [];
  for (let attempt = 0; attempt <= 5; attempt++) {
    if (attempt) {
      await page.keyboard.press("F9");
      await warm(page);
    }
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeVisible();
    samples.push(await resources(page, cdp));
  }
  const after = await autosave();
  const result = { chromium: browser.version(), viewport: page.viewportSize(), small, memory, samples,
    autosavePhases: after.phases };
  await test.info().attach("playtest-resources", {
    contentType: "application/json", body: Buffer.from(JSON.stringify(result, null, 2)),
  });
  report("Playtest resources", { driver: small.driver, memory, autosavePhases: after.phases,
    compileMs: [small.compileMs, samples[0].compileMs],
    nodes: [small, ...samples].map((s) => s.nodes),
    heapMiB: samples.map((s) => +s.jsHeapMiB.toFixed(2)),
    before: samples[0].counts, after: samples.at(-1)!.counts,
  });
  expect(memory.samples).toBeGreaterThan(0);
  expect(memory.frames).toBeGreaterThan(0);
  expect(prior.snapshot).toBeTruthy();
  expect(prior.phases.length).toBeGreaterThan(0);
  expect(prior.phases.filter((phase) => ["countdown", "playing", "resuming"].includes(phase))).toEqual([]);
  expect(after.phases).toEqual(prior.phases);
  expect(after.snapshot === prior.snapshot).toBe(true);
  expect(small.counts.Texture).toBeGreaterThan(0);
  expect(small.counts.Program).toBeGreaterThan(0);
  expect(small.filters).toBeGreaterThan(0);
  for (const sample of [small, ...samples]) {
    expect(sample.compileMs).toHaveLength(1);
    expect(sample.textures).toBe(1);
    expect(sample.renderTextures).toBe(0);
    expect(sample.visible).toBeGreaterThan(0);
    expect(sample.visible).toBeLessThanOrEqual(VISIBLE_BUDGET);
    expect(sample.nodes).toBeGreaterThan(0);
    expect(sample.nodes).toBeLessThanOrEqual(NODE_BUDGET);
    expect(sample.canvases).toBe(1);
    expect(sample.filters).toBe(small.filters);
  }
  for (const sample of samples) {
    expect(sample.counts).toEqual(samples[0].counts);
    expect(sample.jsHeapMiB - samples[0].jsHeapMiB).toBeLessThan(12);
  }
  await cdp.detach();
});
