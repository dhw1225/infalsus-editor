import { expect, test } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createPerspectiveLayout, projectGamePoint } from "../src/core";
import { readFileSync } from "node:fs";
const reference = JSON.parse(readFileSync(new URL("../tests/fixtures/physical-camera-screenshot.json", import.meta.url), "utf8"));
import { evaluatePlayfieldReference } from "../tests/helpers/playfieldReference";
import { waitForSceneReady } from "./helpers/scene-ready";

test.use({ launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } });

for (const renderer of ["canvas", "webgl"] as const) {
  test(`exports the ${renderer} physical-camera frame for reference comparison`, async ({ page }, testInfo) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`/?visual-test=1&renderer=${renderer}&visual-resolution=1`);
    await page.getByRole("button", { name: "新建工程" }).click();
    await page.getByRole("dialog").getByLabel("工程名").fill("Physical Camera Reference");
    await page.getByRole("dialog").getByRole("button", { name: "创建工程" }).click();
    const host = page.getByTestId("perspective-editor");
    await waitForSceneReady(host);
    await page.getByRole("button", { name: "GROUND 网格", exact: true }).click();
    await page.getByLabel("水平对齐", { exact: true }).uncheck();
    await waitForSceneReady(host);
    await expect(host).toHaveAttribute("data-renderer", renderer);
    await expect(host).toHaveAttribute("data-camera-gate-fit", "horizontal");
    expect(Number(await host.getAttribute("data-camera-effective-fov"))).toBeCloseTo(51.94506284, 7);
    const box = (await host.boundingBox())!;
    const layout = createPerspectiveLayout(box.width, box.height);
    const output = process.env.PLAYFIELD_QA_OUTPUT_DIR ?? path.dirname(testInfo.outputPath("camera-frame.png"));
    await mkdir(output, { recursive: true });
    await page.screenshot({ path: path.join(output, `camera-${renderer}-editor.png`) });
    await page.screenshot({ path: path.join(output, `camera-${renderer}-frame.png`), clip: {
      x: box.x + layout.viewport.x, y: box.y + layout.viewport.y,
      width: layout.viewport.width, height: layout.viewport.height,
    } });
    const canonical = { x: 0, y: 0, width: 1920, height: 1080 };
    const landmarks = {
      ground: projectGamePoint(canonical, { x: 0.002000305, y: 0, z: -1.499999046 }),
      sky: projectGamePoint(canonical, { x: 0.002000305, y: 0.469809979, z: -1.499999046 }),
      far: projectGamePoint(canonical, { x: 0.002000305, y: 0, z: 18.681812286 }),
    };
    expect(landmarks.ground.y).toBeCloseTo(964.6455, 3);
    expect(landmarks.sky.y).toBeCloseTo(688.2808, 3);
    expect(landmarks.far.y).toBeCloseTo(113.4592, 3);
    await writeFile(path.join(output, `camera-${renderer}-metrics.json`), JSON.stringify({ renderer, viewport: layout.viewport, landmarks, reference: evaluatePlayfieldReference(reference.contentRect), canonical: evaluatePlayfieldReference(canonical) }, null, 2));
    expect(errors).toEqual([]);
  });
}
