/** Builds an offline geometry comparison; the reference bitmap stays outside the repository.
 * Usage: node tools/render-playfield-comparison.mjs reference.png capturesDir outputDir
 */
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [referencePath, capturesDir, outputDir] = process.argv.slice(2);
if (!referencePath || !capturesDir || !outputDir) throw new Error("Expected reference.png, capturesDir and outputDir");
const repo = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const relative = path.relative(repo, path.resolve(outputDir));
if (!relative.startsWith("..") && !path.isAbsolute(relative)) throw new Error("Reference comparisons must be written outside the repository");
const fixture = JSON.parse(await readFile(new URL("../tests/fixtures/physical-camera-screenshot.json", import.meta.url), "utf8"));
const referenceBytes = await readFile(referencePath);
if (createHash("sha256").update(referenceBytes).digest("hex") !== fixture.sourceSha256) throw new Error("The screenshot differs from the measured reference fixture");
const metrics = JSON.parse(await readFile(path.join(capturesDir, "camera-webgl-metrics.json"), "utf8"));
const canvasMetrics = JSON.parse(await readFile(path.join(capturesDir, "camera-canvas-metrics.json"), "utf8"));
if (JSON.stringify(metrics.reference) !== JSON.stringify(canvasMetrics.reference)) throw new Error("Renderer geometry metrics differ");
const imageData = (bytes) => `data:image/png;base64,${bytes.toString("base64")}`;
const escape = (value) => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");
const results = fixture.measurements.map((measurement) => {
  const predicted = metrics.reference.values[measurement.id];
  const extent = measurement.axis === "x" ? fixture.contentRect.width : fixture.contentRect.height;
  return { ...measurement, predicted, errorPx: Math.abs(predicted - measurement.observed), errorPercent: Math.abs(predicted - measurement.observed) / extent * 100 };
});
const maxErrorPercent = Math.max(...results.map((r) => r.errorPercent));
if (maxErrorPercent >= 1) throw new Error(`Reference geometry exceeds 1%: ${maxErrorPercent}`);
const cx = fixture.contentRect.x + fixture.contentRect.width / 2;
const cy = fixture.contentRect.y + fixture.contentRect.height / 2;
const oldScale = 1 / 1.1851853366070861;
const polyline = (points, attributes = "") => `<polyline points="${points.map((p) => `${p.x},${p.y}`).join(" ")}" fill="none" stroke-width="3" vector-effect="non-scaling-stroke" ${attributes}/>`;
const wireframe = (lines, className) => `<g class="${className}">${Object.entries(lines).map(([name, points]) => polyline(points, `data-line="${name}"`)).join("")}</g>`;
const oldLines = Object.fromEntries(Object.entries(metrics.reference.lines).map(([name, points]) => [name, points.map((p) => ({ x: cx + (p.x - cx) * oldScale, y: cy + (p.y - cy) * oldScale }))]));
const observed = results.map((m) => {
  let x = cx, y = m.observed;
  if (m.scanY !== undefined) { x = m.observed; y = m.scanY; }
  if (m.id === "groundWidth") return "";
  return `<circle cx="${x}" cy="${y}" r="7" fill="none" stroke="#fff" stroke-width="2" vector-effect="non-scaling-stroke"><title>${escape(m.label)}</title></circle>`;
}).join("");
const masks = fixture.excludedRects.map((r) => `<rect x="${r.x}" y="${r.y}" width="${r.width}" height="${r.height}" fill="#05080d" opacity=".82"/>`).join("");
const rect = fixture.contentRect;
const referencePanel = `<div class="picture"><img src="${imageData(referenceBytes)}" alt="User supplied game screenshot"/><svg viewBox="0 0 ${fixture.imageSize.width} ${fixture.imageSize.height}"><g class="masks">${masks}</g><rect x="${rect.x}" y="${rect.y}" width="${rect.width}" height="${rect.height}" fill="none" stroke="#91a3b9" stroke-dasharray="12 9" stroke-width="2"/>${wireframe(oldLines,"old")}${wireframe(metrics.reference.lines,"current")}${observed}</svg></div>`;
const editorPanels = [];
for (const renderer of ["webgl", "canvas"]) {
  const bytes = await readFile(path.join(capturesDir, `camera-${renderer}-frame.png`));
  editorPanels.push(`<article><h2>${renderer === "webgl" ? "WebGL" : "Canvas"} · 实际编辑画幅</h2><div class="picture"><img src="${imageData(bytes)}" alt="${renderer} editor frame"/><svg viewBox="0 0 1920 1080">${wireframe(metrics.canonical.lines,"current")}</svg></div></article>`);
}
const rows = results.map((r) => `<tr><td>${escape(r.label)}</td><td>${r.observed.toFixed(2)}</td><td>${r.predicted.toFixed(2)}</td><td>${r.errorPx.toFixed(2)}</td><td>${r.errorPercent.toFixed(3)}%</td><td>±${r.uncertaintyPx}px</td></tr>`).join("");
const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>In Falsus 物理相机几何核验</title><style>
*{box-sizing:border-box}body{margin:0;background:#0a1018;color:#e3edf8;font:14px/1.6 system-ui,"Microsoft YaHei UI",sans-serif;padding:24px}h1{font-size:24px;margin:0 0 8px}h2{font-size:15px;margin:0 0 10px}p{color:#a9bbcf;margin:6px 0 14px}.controls{display:flex;gap:22px;margin:16px 0}.grid{display:grid;grid-template-columns:1fr 1fr;gap:18px;align-items:start}.reference{grid-row:span 2}article{background:#121d2b;border:1px solid #2d3d51;border-radius:10px;padding:14px}.picture{position:relative;line-height:0;overflow:hidden}.picture img{width:100%;height:auto}.picture svg{position:absolute;inset:0;width:100%;height:100%}.current{stroke:#37f4b0}.old{stroke:#ffaf48;stroke-dasharray:9 7;opacity:.9}.masks{display:none}.hide-current .current,.hide-old .old{display:none}.show-masks .masks{display:block}table{width:100%;border-collapse:collapse;margin-top:18px;background:#121d2b}td,th{padding:8px 12px;text-align:left;border-bottom:1px solid #28374b}th{color:#9eb1c8}strong{color:#37f4b0}.note{max-width:1100px}.legend{color:#37f4b0}.legend span{color:#ffaf48}code{font-size:12px}footer{font-size:12px;color:#9bacc0;margin-top:18px}
</style><h1>Physical Camera · Horizontal Gate Fit</h1><p>36×24 mm · 焦距 20.784610748291 mm · 16:9 有效垂直 FOV 51.94506284° · 几何参数与相机位置保持原生值</p><p class="legend">绿色：修正后的几何　<span>橙色虚线：旧的垂直 60° 简化</span>　白圈：参考截图测量位置</p><div class="controls"><label><input type="checkbox" id="current" checked>显示新几何</label><label><input type="checkbox" id="old" checked>显示旧几何</label><label><input type="checkbox" id="masks">显示不参与测量的覆盖区</label></div><div class="grid"><article class="reference"><h2>游戏参考截图 · 原始比例与完整画面</h2>${referencePanel}<p class="note">灰色虚线标出游戏内容范围；控制栏和 HUD 遮挡不参与测量。比较使用等比缩放与居中，不把裁剩的图片拉伸到 16:9。SKY 横线渐隐端点不作为几何宽度证据。</p></article>${editorPanels.join("")}</div><h2 style="margin-top:24px">独立参考测量 · 最大归一化位置误差 <strong>${maxErrorPercent.toFixed(3)}%</strong></h2><table><thead><tr><th>参考位置</th><th>截图测量 / px</th><th>新模型 / px</th><th>绝对误差 / px</th><th>画幅归一化误差</th><th>判读不确定度</th></tr></thead><tbody>${rows}</tbody></table><p class="note">误差阈值为相应画幅尺寸的 1%；表内不确定度单独列出，没有用于放宽通过阈值。内容边界判读约 ±${fixture.contentRectUncertaintyPx}px。独立数值投影测试另采用 0.1px 容差。原创材质的色彩、纹样和辉光不参与整体像素评分。</p><footer>Source SHA-256: <code>${fixture.sourceSha256}</code></footer><script>document.querySelector('#current').onchange=e=>document.body.classList.toggle('hide-current',!e.target.checked);document.querySelector('#old').onchange=e=>document.body.classList.toggle('hide-old',!e.target.checked);document.querySelector('#masks').onchange=e=>document.body.classList.toggle('show-masks',e.target.checked);</script></html>`;
await mkdir(outputDir, { recursive: true });
await writeFile(path.join(outputDir, "comparison.html"), html);
await writeFile(path.join(outputDir, "measurements.json"), JSON.stringify({ sourceSha256: fixture.sourceSha256, contentRect: fixture.contentRect, maxErrorPercent, results }, null, 2));
console.log(JSON.stringify({ outputDir, maxErrorPercent, results }, null, 2));
