import { expect, test } from "@playwright/test";
import { seedPreferences } from "../e2e/helpers/playtest";
import { FRAME_COUNT, openStressChart, sampleInputs } from "../e2e/helpers/playtest-load";
import { distribution, report } from "../tests/helpers/playtestStress";

for (const [count, density] of [[10_000, "steady"], [30_000, "peak"]] as const) {
  test(`measures production play with ${count} notes and ${density} density`, async ({ page, browser }, info) => {
    await seedPreferences(page, { prerollUs: 0 });
    await openStressChart(page, count, density);
    const adapter = await page.locator(".pt-field canvas").evaluate((canvas: HTMLCanvasElement) => {
      const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
      if (!gl || gl.isContextLost()) throw new Error("No active WebGL adapter");
      const debug = gl.getExtension("WEBGL_debug_renderer_info");
      return {
        name: String(gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)),
        version: String(gl.getParameter(gl.VERSION)),
        width: gl.drawingBufferWidth, height: gl.drawingBufferHeight,
        interfaces: {
          raw: "onpointerrawupdate" in window,
          coalesced: "getCoalescedEvents" in PointerEvent.prototype,
          pointerLock: "requestPointerLock" in Element.prototype,
          outputTimestamp: "getOutputTimestamp" in AudioContext.prototype,
        },
      };
    });
    const capture = await sampleInputs(page, 2_500);
    await page.keyboard.press("Escape");
    const { frameTimes, elapsedMs, judged, maxNodes, laneChanges, cursorChanges, dpr, keyToLaneMs } = capture;
    const result = {
      project: info.project.name, browser: browser.version(), viewport: page.viewportSize(), dpr, adapter,
      count, density, elapsedMs, judged, maxNodes, maxVisible: capture.maxVisible, laneChanges, cursorChanges,
      frameMs: distribution(frameTimes), laneResponseMs: distribution(keyToLaneMs),
      callbacksPerSecond: frameTimes.length * 1_000 / elapsedMs,
    };
    report("Production playtest", result);
    await info.attach("playtest-production", {
      contentType: "application/json", body: Buffer.from(JSON.stringify({ ...result, frameTimes, keyToLaneMs })),
    });
    // RAF cadence depends on the host, compositor and driver. Require a live,
    // uninstrumented round accepting both kinds of input, with no FPS assumption.
    expect(capture.profiled).toBe(false);
    expect(frameTimes.length).toBeGreaterThanOrEqual(FRAME_COUNT);
    expect(judged).toBeGreaterThan(100);
    expect(laneChanges).toBeGreaterThan(frameTimes.length * 0.8);
    expect(cursorChanges).toBeGreaterThan(frameTimes.length * 0.8);
    expect(capture.maxVisible).toBeGreaterThan(density === "peak" ? 300 : 100);
    expect(capture.maxVisible).toBeLessThanOrEqual(512);
    expect(maxNodes).toBeGreaterThan(0);
    expect(maxNodes).toBeLessThanOrEqual(768);
    if (info.project.name === "swiftshader") expect(adapter.name).toMatch(/SwiftShader/i);
  });
}
