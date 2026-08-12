import { expect, test } from "@playwright/test";
import {
  createPerspectiveLayout,
  groundLaneCoordinatePoint,
  skyPoint,
} from "../src/core";
import { waitForSceneReady } from "./helpers/scene-ready";

test.use({
  launchOptions: {
    args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  },
});

test("renders the deterministic high-quality WebGL material path", async ({ page }) => {
  test.setTimeout(60_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/?visual-test=1&renderer=webgl&visual-time-us=1250000&visual-seed=0.417239&visual-resolution=1");
  await page.getByRole("button", { name: "新建工程" }).click();
  await page.getByRole("dialog").getByLabel("工程名").fill("WebGL Visual Test");
  await page.getByRole("dialog").getByRole("button", { name: "创建工程" }).click();

  const viewport = page.getByTestId("perspective-editor");
  await expect(viewport.locator("canvas")).toBeVisible();
  await expect(viewport).toHaveAttribute("data-renderer", "webgl");
  await expect(viewport).toHaveAttribute("data-renderer-quality", "high");
  await expect(viewport).toHaveAttribute("data-filter-quality", "webgl");
  await expect(viewport).toHaveAttribute("data-filter-count", "3");
  await expect(viewport).toHaveAttribute("data-surface-mesh-count", "4");
  await expect(viewport).toHaveAttribute("data-frame-ready", /:\d+x\d+:1250000$/);
  await waitForSceneReady(viewport);
  await expect(viewport).toHaveAttribute("data-visual-seed", "0.417239");

  await page.locator(".time-field input").fill("1.250");
  await page.getByLabel("吸附").uncheck();
  const box = await viewport.boundingBox();
  expect(box).not.toBeNull();
  const layout = createPerspectiveLayout(box!.width, box!.height);

  await page.getByText("Tap", { exact: true }).click();
  await viewport.click({ position: groundLaneCoordinatePoint(layout, 1.5, 0.26) });
  await page.getByText("Hold", { exact: true }).click();
  await viewport.click({ position: groundLaneCoordinatePoint(layout, 4.5, 0.48) });
  await page.getByText("左 Flick", { exact: true }).click();
  await viewport.click({ position: skyPoint(layout, 0.30, 0.62) });
  await page.getByText("右 Flick", { exact: true }).click();
  await viewport.click({ position: skyPoint(layout, 0.72, 0.54) });
  await page.getByText("SkyArea", { exact: true }).click();
  await viewport.click({ position: skyPoint(layout, 0.50, 0.36) });

  await expect(viewport).toHaveAttribute("data-visible-note-heads", "4");
  await expect(viewport).toHaveAttribute("data-visible-skyarea-segments", "1");
  await waitForSceneReady(viewport);
  await expect(viewport).toHaveScreenshot("webgl-mixed-stage-1440x900.png", {
    animations: "disabled",
    maxDiffPixels: 1_500,
  });
});
