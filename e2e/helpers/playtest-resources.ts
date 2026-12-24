import type { CDPSession, Page } from "@playwright/test";
import { AUTOSAVE_STORAGE_KEY } from "../../src/persistence/appDataRepository";

const glNames = ["Texture", "Buffer", "Framebuffer", "Renderbuffer", "Program", "VertexArray"] as const;
type GlName = typeof glNames[number];
type GlCounters = Record<GlName, number> & { id: number };
type Gl = WebGLRenderingContext | WebGL2RenderingContext;
declare global {
  interface Window {
    playtestGlCounts: (gl: Gl) => GlCounters | undefined;
    playtestAutosavePhases: string[];
  }
}

/** A pending editor debounce previously serialized 30k objects on the
 * first playable frames. Forward the real write, recording only its phase. */
export async function watchAutosaves(page: Page) {
  await page.addInitScript((key) => {
    const write = Storage.prototype.setItem;
    window.playtestAutosavePhases = [];
    Storage.prototype.setItem = function (name, text) {
      write.call(this, name, text);
      if (name === key && this === localStorage) {
        const field = document.querySelector<HTMLElement>(".pt-shell");
        window.playtestAutosavePhases.push(field?.dataset.phase ?? "editor");
      }
    };
  }, AUTOSAVE_STORAGE_KEY);
  return () => page.evaluate((key) => ({
    snapshot: localStorage.getItem(key), phases: window.playtestAutosavePhases,
  }), AUTOSAVE_STORAGE_KEY);
}

/** Count successful creates minus explicit deletes per context. No handles are
 * retained by the counters. Install only in the resource test, before Pixi. */
export async function watchWebGL(page: Page) {
  await page.addInitScript((names) => {
    const contexts = new WeakMap<Gl, GlCounters>();
    const seen = new WeakSet<object>();
    let sequence = 0;
    window.playtestGlCounts = (gl) => contexts.get(gl);
    for (const prototype of [WebGLRenderingContext.prototype, WebGL2RenderingContext.prototype]) {
      for (const name of names) {
        const methods = prototype as unknown as Record<string, (handle?: object) => object | null>;
        const create = methods["create" + name];
        const destroy = methods["delete" + name];
        if (!create || !destroy) continue;
        methods["create" + name] = function (this: Gl) {
          const handle = create.call(this);
          if (handle) {
            if (!contexts.has(this)) contexts.set(this, {
              id: ++sequence, Texture: 0, Buffer: 0, Framebuffer: 0, Renderbuffer: 0, Program: 0, VertexArray: 0,
            });
            contexts.get(this)![name]++;
            seen.add(handle);
          }
          return handle;
        };
        methods["delete" + name] = function (this: Gl, handle?: object) {
          const result = destroy.call(this, handle);
          if (handle && seen.delete(handle)) contexts.get(this)![name]--;
          return result;
        };
      }
    }
  }, glNames);
}

export async function resources(page: Page, devtools: CDPSession) {
  // Sampling paused rounds at the same density separates retained memory
  // from frame allocations and the deliberate input log of the active round.
  await devtools.send("HeapProfiler.collectGarbage");
  const { usedSize } = await devtools.send("Runtime.getHeapUsage");
  const drawing = await page.locator(".pt-field").evaluate((host) => {
    const canvas = host.querySelector("canvas")!;
    const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
    if (!gl || gl.isContextLost()) throw new Error("Missing or lost WebGL context");
    const counts = window.playtestGlCounts(gl);
    if (!counts) throw new Error("WebGL allocations were not recorded");
    const debug = gl.getExtension("WEBGL_debug_renderer_info");
    return {
      driver: String(gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)),
      dpr: window.devicePixelRatio, compileMs: window.__INFALSUS_PERFORMANCE__?.["playtest-compile-ms"]?.durations,
      counts, canvases: host.querySelectorAll("canvas").length,
      nodes: Number(host.dataset.sceneNodeCount), filters: Number(host.dataset.filterCount),
      textures: Number(host.dataset.managedTextureCount), renderTextures: Number(host.dataset.managedRenderTextureCount),
      visible: Number(host.dataset.visibleNotes),
    };
  });
  return { ...drawing, jsHeapMiB: usedSize / (1 << 20) };
}

/** Deliberately separate from the frame-budget scenario. Heap sampling and
 * GC tracing perturb the measured page. They estimate churn, not latency. */
export async function memoryProfile(page: Page, devtools: CDPSession) {
  type TraceEvent = { name: string; pid: number; tid: number; ts: number; dur: number };
  const events: TraceEvent[] = [];
  devtools.on("Tracing.dataCollected", ({ value }) => {
    for (const event of value) {
      if (event.name === "pt-allocation-start" || event.name === "pt-allocation-end" ||
          (event.ph === "X" && (event.name === "MinorGC" || event.name === "MajorGC"))) {
        events.push({ name: event.name, pid: Number(event.pid), tid: Number(event.tid),
          ts: Number(event.ts), dur: Number(event.dur ?? 0) });
      }
    }
  });
  // Mark the renderer's main thread explicitly. Browser, worker and GC
  // helper threads share the same trace and must not inflate its pause time.
  await devtools.send("Tracing.start", { categories: "devtools.timeline,v8,blink.user_timing" });
  await devtools.send("HeapProfiler.startSampling", {
    samplingInterval: 32_768, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true,
  });
  const frames = await page.evaluate(async () => {
    const metric = window.__INFALSUS_PERFORMANCE__!["playtest-scene-ms"];
    const start = metric.count;
    performance.mark("pt-allocation-start");
    for (let i = 0; i < 40; i++) await new Promise(requestAnimationFrame);
    performance.mark("pt-allocation-end");
    return metric.count - start;
  });
  const { profile } = await devtools.send("HeapProfiler.stopSampling");
  const complete = new Promise<boolean>((resolve) =>
    devtools.once("Tracing.tracingComplete", (event) => resolve(event.dataLossOccurred)));
  await devtools.send("Tracing.end");
  if (await complete) throw new Error("GC trace overflowed");
  const start = events.find(({ name }) => name === "pt-allocation-start");
  const end = events.find(({ name }) => name === "pt-allocation-end");
  if (!start || !end || end.ts <= start.ts) throw new Error("Missing GC sampling interval");
  const collections = events.filter((event) => event.pid === start.pid && event.tid === start.tid &&
    event.ts >= start.ts && event.ts < end.ts && (event.name === "MinorGC" || event.name === "MajorGC"));
  const sizes: Record<string, number> = Object.create(null);
  const visit = (node: typeof profile.head) => {
    const key = node.callFrame.functionName || "(anonymous)";
    sizes[key] = (sizes[key] ?? 0) + node.selfSize;
    node.children.forEach(visit);
  };
  visit(profile.head);
  return {
    elapsedMs: (end.ts - start.ts) / 1_000, frames, samples: profile.samples.length,
    allocationsMiB: Object.values(sizes).reduce((a, b) => a + b, 0) / (1 << 20),
    topAllocators: Object.entries(sizes).sort((a, b) => b[1] - a[1]).slice(0, 8),
    minorGC: collections.filter(({ name }) => name === "MinorGC").length,
    majorGC: collections.filter(({ name }) => name === "MajorGC").length,
    longestGCms: Math.max(0, ...collections.map((c) => c.dur)) / 1_000,
    totalGCms: collections.reduce((total, c) => total + c.dur, 0) / 1_000,
  };
}
