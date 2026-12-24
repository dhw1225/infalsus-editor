import { useEffect, useRef, useState } from "react";
import "pixi.js/unsafe-eval";
import {
  Application,
  BlurFilter,
  NoiseFilter,
  type FillGradient,
} from "pixi.js";
import { useEditorStore } from "../../store/editorStore";
import {
  addEditorLayers,
  createEditorLayers,
  destroyManagedFilters,
  type EditorLayers,
  type PerspectiveRenderCapabilities,
  type VisualNode,
} from "./pixiScene";
import {
  createCanvasPalette,
  PERSPECTIVE_THEME,
  resolveCanvasPalette,
  type CanvasPalette,
} from "./perspectiveTheme";
import { currentPerspectiveVisualTestConfig } from "./visualTestConfig";

export function glowCompositionResolution(width: number, height: number, resolution: number): number {
  const longestPhysicalEdge = Math.max(1, width, height) * Math.max(1, resolution);
  return Math.max(0.25, Math.min(0.5, 1_024 / longestPhysicalEdge));
}

// Pixi rounds its backing texture to whole device pixels, which can leave the
// screen fractionally smaller than the client area at 125% or 150%. Allocate
// the last pixel in full. Projection and pointer coordinates stay in CSS pixels.
export function backingExtent(cssPixels: number, resolution: number): number {
  return Math.ceil(cssPixels * resolution) / resolution;
}

function updateLayerFilterResolution(layers: EditorLayers, width: number, height: number, resolution: number): void {
  const glowResolution = glowCompositionResolution(width, height, resolution);
  for (const filter of layers.managedFilters) {
    if (filter instanceof BlurFilter) filter.resolution = glowResolution;
  }
}

function installLayerFilters(layers: EditorLayers, width: number, height: number): void {
  if (!layers.capabilities.highQualityFilters) return;
  const noise = new NoiseFilter({
    noise: 0.035,
    seed: layers.capabilities.visualSeed,
    resolution: Math.min(1, layers.capabilities.resolution),
  });
  const trackGlow = new BlurFilter({
    strength: 5,
    quality: 1,
    kernelSize: 5,
    padding: 12,
    resolution: glowCompositionResolution(width, height, layers.capabilities.resolution),
  });
  const surfaceGlow = new BlurFilter({
    strength: 2.5,
    quality: 1,
    kernelSize: 5,
    padding: 8,
    resolution: glowCompositionResolution(width, height, layers.capabilities.resolution),
  });
  layers.atmosphere.filters = [noise];
  layers.trackGlow.filters = [trackGlow];
  layers.surfaceHighlight.filters = [surfaceGlow];
  layers.managedFilters.push(noise, trackGlow, surfaceGlow);
}

export function usePerspectivePixi() {
  const hostRef = useRef<HTMLDivElement>(null);
  const appRef = useRef<Application | null>(null);
  const layersRef = useRef<EditorLayers | null>(null);
  const visualsRef = useRef(new Map<string, VisualNode>());
  const gradientsRef = useRef<FillGradient[]>([]);
  const paletteRef = useRef<CanvasPalette>(createCanvasPalette(PERSPECTIVE_THEME));
  const [rendererReady, setRendererReady] = useState(false);
  const [rendererKind, setRendererKind] = useState<"webgl" | "canvas">();
  const [rendererError, setRendererError] = useState<string>();
  const [sceneSize, setSceneSize] = useState({ width: 0, height: 0, version: 0 });

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const palette = resolveCanvasPalette(host);
    paletteRef.current = palette;
    const visualTestConfig = currentPerspectiveVisualTestConfig();
    const getResolution = () => visualTestConfig?.resolution
      ?? Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    const preferences = visualTestConfig?.renderer
      ? [visualTestConfig.renderer]
      : ["webgl", "canvas"] as const;
    let disposed = false;
    let activeApp: Application | null = null;
    let activeLayers: EditorLayers | null = null;
    let densityQuery: MediaQueryList | undefined;
    const resize = () => {
      if (!activeApp || disposed) return;
      const width = Math.max(1, host.clientWidth);
      const height = Math.max(1, host.clientHeight);
      const resolution = getResolution();
      host.setAttribute("data-scene-ready", "false");
      host.setAttribute("data-frame-ready", "");
      host.setAttribute("data-render-resolution", String(resolution));
      activeApp.renderer.resize(backingExtent(width, resolution), backingExtent(height, resolution), resolution);
      if (activeLayers) updateLayerFilterResolution(activeLayers, width, height, resolution);
      setSceneSize((previous) => ({ width, height, version: previous.version + 1 }));
    };
    const monitorDensity = () => {
      if (visualTestConfig || disposed) return;
      densityQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      densityQuery.addEventListener("change", monitorDensity, { once: true });
      resize();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    monitorDensity();
    const destroyApp = (app: Application, layers?: EditorLayers | null) => {
      try {
        if (layers) destroyManagedFilters(layers);
        // StrictMode/fallback initialization can overlap another live renderer.
        // A boolean true also clears Pixi's shared texture pool in Pixi 8;
        // returning live text textures to that cleared pool then crashes.
        app.destroy({ removeView: true, releaseGlobalResources: false }, { children: true });
      } catch {
        // A renderer can fail during initialization before it has a complete teardown path.
      }
    };
    const initialize = async () => {
      let lastError: unknown;
      for (const preference of preferences) {
        const app = new Application();
        let attemptLayers: EditorLayers | null = null;
        try {
          const resolution = getResolution();
          await app.init({
            width: backingExtent(host.clientWidth, resolution),
            height: backingExtent(host.clientHeight, resolution),
            autoStart: preference === "canvas",
            preference: [preference],
            antialias: true,
            backgroundColor: palette.background,
            resolution,
            autoDensity: true,
          });
          if (disposed) {
            destroyApp(app);
            return;
          }
          const capabilities: PerspectiveRenderCapabilities = {
            renderer: preference,
            highQualityFilters: preference === "webgl",
            resolution,
            visualSeed: visualTestConfig?.seed ?? 0.417_239,
            reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
          };
          const layers = createEditorLayers(palette, capabilities);
          attemptLayers = layers;
          installLayerFilters(layers, app.screen.width, app.screen.height);
          addEditorLayers(app.stage, layers);
          host.appendChild(app.canvas);
          activeApp = app;
          activeLayers = layers;
          appRef.current = app;
          layersRef.current = layers;
          setRendererKind(preference);
          setRendererError(undefined);
          if (preference === "canvas") {
            useEditorStore.getState().setStatusMessage("WebGL 预览不可用，已切换到 Canvas 渲染器");
          }
          setRendererReady(true);
          resize();
          host.setAttribute("data-filter-quality", preference === "webgl" ? "webgl" : "canvas");
          host.setAttribute("data-filter-count", String(layers.managedFilters.length));
          host.setAttribute("data-managed-texture-count", "0");
          host.setAttribute("data-managed-render-texture-count", "0");
          return;
        } catch (error) {
          lastError = error;
          destroyApp(app, attemptLayers);
        }
      }
      if (disposed) return;
      const detail = lastError instanceof Error ? lastError.message : String(lastError);
      const message = `透视预览初始化失败：${detail}`;
      setRendererError(message);
      useEditorStore.getState().setStatusMessage(message);
    };
    void initialize();
    return () => {
      disposed = true;
      observer.disconnect();
      densityQuery?.removeEventListener("change", monitorDensity);
      visualsRef.current.clear();
      gradientsRef.current.forEach((gradient) => gradient.destroy());
      gradientsRef.current = [];
      appRef.current = null;
      layersRef.current = null;
      if (activeApp) destroyApp(activeApp, activeLayers);
    };
  }, []);

  return {
    appRef,
    gradientsRef,
    hostRef,
    layersRef,
    paletteRef,
    rendererError,
    rendererKind,
    rendererReady,
    sceneSize,
    visualsRef,
  };
}
