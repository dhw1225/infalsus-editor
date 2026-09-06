import { expect, type Locator } from "@playwright/test";

export async function waitForSceneReady(viewport: Locator, previousVersion = -1) {
  await expect.poll(async () => viewport.evaluate((element, previousVersion) => {
    const width = Number(element.getAttribute("data-scene-width"));
    const height = Number(element.getAttribute("data-scene-height"));
    return Number(element.getAttribute("data-scene-layout-version")) > previousVersion
      && element.getAttribute("data-scene-ready") === "true"
      && Number(element.getAttribute("data-playfield-width")) > 0
      && Number(element.getAttribute("data-playfield-height")) > 0
      && Math.abs(Number(element.getAttribute("data-playfield-width")) / Number(element.getAttribute("data-playfield-height")) - 16 / 9) < 1e-8
      && element.querySelector("canvas") !== null
      && width === (element as HTMLElement).clientWidth
      && height === (element as HTMLElement).clientHeight;
  }, previousVersion), { timeout: 30_000 }).toBe(true);
  const metrics = await viewport.evaluate((element) => ({
    width: Number(element.getAttribute("data-scene-width")),
    height: Number(element.getAttribute("data-scene-height")),
    clientWidth: (element as HTMLElement).clientWidth,
    clientHeight: (element as HTMLElement).clientHeight,
    version: Number(element.getAttribute("data-scene-layout-version")),
  }));
  expect(metrics.width).toBe(metrics.clientWidth);
  expect(metrics.height).toBe(metrics.clientHeight);
  expect(metrics.version).toBeGreaterThan(previousVersion);
  return metrics;
}
