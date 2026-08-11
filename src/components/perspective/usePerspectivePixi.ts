import { useEffect, useRef, useState } from "react";
import "pixi.js/unsafe-eval";
import { Application, type FillGradient } from "pixi.js";
import { useEditorStore } from "../../store/editorStore";
import {
  addEditorLayers,
  createEditorLayers,
  type EditorLayers,
  type VisualNode,
} from "./pixiScene";
import {
  PERSPECTIVE_THEME,
  resolveCanvasPalette,
  type CanvasPalette,
} from "./perspectiveTheme";

export function usePerspectivePixi() {
  const hostRef = useRef<HTMLDivElement>(null);
  const appRef = useRef<Application | null>(null);
  const layersRef = useRef<EditorLayers | null>(null);
  const visualsRef = useRef(new Map<string, VisualNode>());
  const gradientsRef = useRef<FillGradient[]>([]);
  const paletteRef = useRef<CanvasPalette>(PERSPECTIVE_THEME);
  const [rendererReady, setRendererReady] = useState(false);
  const [rendererKind, setRendererKind] = useState<"webgl" | "canvas">();
  const [rendererError, setRendererError] = useState<string>();
  const [sizeVersion, setSizeVersion] = useState(0);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const palette = resolveCanvasPalette(host);
    paletteRef.current = palette;
    Object.assign(PERSPECTIVE_THEME, palette);
    let disposed = false;
    let activeApp: Application | null = null;
    const observer = new ResizeObserver(() => {
      if (activeApp) {
        const width = Math.max(1, host.clientWidth);
        const height = Math.max(1, host.clientHeight);
        if (activeApp.screen.width !== width || activeApp.screen.height !== height) {
          activeApp.renderer.resize(width, height);
        }
      }
      setSizeVersion((value) => value + 1);
    });
    observer.observe(host);
    const destroyApp = (app: Application) => {
      try {
        app.destroy(true, { children: true });
      } catch {
        // A renderer can fail during initialization before it has a complete teardown path.
      }
    };
    const initialize = async () => {
      let lastError: unknown;
      for (const preference of ["webgl", "canvas"] as const) {
        const app = new Application();
        try {
          await app.init({
            resizeTo: host,
            preference: [preference],
            antialias: true,
            backgroundColor: palette.background,
            resolution: window.devicePixelRatio,
            autoDensity: true,
          });
          if (disposed) {
            destroyApp(app);
            return;
          }
          const layers = createEditorLayers();
          addEditorLayers(app.stage, layers);
          host.appendChild(app.canvas);
          activeApp = app;
          appRef.current = app;
          layersRef.current = layers;
          setRendererKind(preference);
          setRendererError(undefined);
          if (preference === "canvas") {
            useEditorStore.getState().setStatusMessage("WebGL 预览不可用，已切换到 Canvas 渲染器");
          }
          setRendererReady(true);
          setSizeVersion((value) => value + 1);
          return;
        } catch (error) {
          lastError = error;
          destroyApp(app);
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
      visualsRef.current.clear();
      gradientsRef.current.forEach((gradient) => gradient.destroy());
      gradientsRef.current = [];
      appRef.current = null;
      layersRef.current = null;
      if (activeApp) destroyApp(activeApp);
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
    sizeVersion,
    visualsRef,
  };
}
