import { expect, type Page } from "@playwright/test";
import type { PerformanceMetric } from "../../src/performance/performanceProbe";
import { stressChart, type StressDensity } from "../../tests/helpers/playtestStress";
import { imports, launch, openSetup } from "./playtest";
import { silentWav } from "./project-fixtures";

export const FRAME_COUNT = 120;
export const PACKETS_PER_FRAME = 64;

export async function openStressChart(page: Page, count: number, density: StressDensity = "steady") {
  await imports(page, stressChart(count, density), "Playtest stress " + count, "/?profile=1");
  await expect(page.getByText("音符 " + count, { exact: true })).toBeVisible();
  await page.locator('input[accept*="audio"]').setInputFiles({
    name: "silence.wav", mimeType: "audio/wav", buffer: silentWav(20),
  });
  await expect(page.getByRole("button", { name: /silence\.wav/ })).toBeVisible();
  await openSetup(page);
  await launch(page);
  await expect(page.locator(".pt-shell")).toHaveAttribute("data-backend", "webgl");
  await warm(page);
}

export async function warm(page: Page) {
  await expect(page.locator(".pt-shell")).toHaveAttribute("data-phase", "playing");
  await page.waitForFunction(() => Number(document.querySelector<HTMLElement>(".pt-hud")?.dataset.judged) >= 60);
}

export async function sampleInputs(page: Page, minimumMs = 0) {
  return page.evaluate(async ({ frames, packets, minimumMs }) => {
    const host = document.querySelector<HTMLElement>(".pt-field")!;
    const left = Number(host.dataset.skyLeft);
    const width = Number(host.dataset.skyRight) - left;
    if (!(width > 0)) throw new Error("Invalid playfield bounds");
    const hud = document.querySelector<HTMLElement>(".pt-hud")!;
    const prior = window.__INFALSUS_PERFORMANCE__;
    const compile = prior?.["playtest-compile-ms"]?.durations;
    const warmCommits = prior?.["playtest-react"]?.count;
    await new Promise(requestAnimationFrame);
    const startJudged = Number(hud.dataset.judged);
    const metrics: Record<string, PerformanceMetric> = {};
    // The production build intentionally removes recording even with ?profile=1.
    if (prior) window.__INFALSUS_PERFORMANCE__ = metrics;
    const start = performance.now();
    let previous = start;
    const frameTimes: number[] = [];
    const keyToLaneMs: number[] = [];
    let maxNodes = 0;
    let maxVisible = 0;
    let cursorChanges = 0;
    let last = host.dataset.lanes;
    let cursor = host.dataset.cursor;
    let n = 0;
    while ((prior ? metrics["playtest-scene-ms"]?.count ?? 0 : frameTimes.length) < frames ||
        previous - start < minimumMs) {
      // Dispatch DOM events, never step the engine or replace a clock. The
      // burst pattern is synthetic and makes no claim about hardware polling.
      for (let i = 0; i < packets; i++) {
        host.dispatchEvent(new PointerEvent("pointerrawupdate", {
          pointerType: "mouse", clientX: left + width * (0.5 + 0.36 * Math.sin((n * packets + i) / 61)),
          bubbles: true,
        }));
      }
      const keySent = performance.now();
      host.dispatchEvent(new KeyboardEvent(n++ % 2 ? "keyup" : "keydown", {
        code: "KeyA", key: "a", bubbles: true,
      }));
      await new Promise(requestAnimationFrame);
      const now = performance.now();
      frameTimes.push(now - previous);
      previous = now;
      maxNodes = Math.max(maxNodes, Number(host.dataset.sceneNodeCount));
      maxVisible = Math.max(maxVisible, Number(host.dataset.visibleNotes));
      if (host.dataset.lanes !== last) {
        // Observable in production. This ends when the updated lane mask
        // is read in JS, not when a physical display presents the frame.
        keyToLaneMs.push(now - keySent);
      }
      if (host.dataset.cursor !== cursor) cursorChanges++;
      last = host.dataset.lanes;
      cursor = host.dataset.cursor;
      if (now - start > 30_000) throw new Error("Insufficient playtest frames");
    }
    return {
      profiled: !!prior, metrics, compile, warmCommits, maxNodes, maxVisible, frameTimes,
      laneChanges: keyToLaneMs.length, cursorChanges, keyToLaneMs, dpr: window.devicePixelRatio,
      elapsedMs: previous - start, judged: Number(hud.dataset.judged) - startJudged,
    };
  }, { frames: FRAME_COUNT, packets: PACKETS_PER_FRAME, minimumMs });
}
