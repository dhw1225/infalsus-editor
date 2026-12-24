import {
  Container,
  type Filter,
  FillGradient,
  Graphics,
  Text,
} from "pixi.js";
import {
  createPerspectiveLayout,
  groundSpanPoints,
  type PerspectivePoint,
} from "../../core";
import {
  createCanvasPalette,
  PERSPECTIVE_THEME,
  type CanvasPalette,
} from "./perspectiveTheme";

export interface EditorLayers {
  playfieldRoot: Container;
  viewportMask: Graphics;
  readonly palette: CanvasPalette;
  readonly capabilities: PerspectiveRenderCapabilities;
  readonly managedFilters: Filter[];
  readonly managedSurfaceMaterials: ManagedSurfaceMaterial[];
  atmosphere: Container;
  trackGlow: Container;
  track: Container;
  surfaceHighlight: Container;
  skyHorizontalGrid: Container;
  grid: Container;
  bodies: Container;
  skyArea: Container;
  notes: Container;
  events: Container;
  edit: Container;
  overlay: Container;
}

export interface ManagedSurfaceMaterial {
  readonly meshCount: number;
  setChartTime(timeUs: number): void;
  destroy(): void;
}

export interface PerspectiveRenderCapabilities {
  readonly renderer: "webgl" | "canvas";
  readonly highQualityFilters: boolean;
  readonly resolution: number;
  readonly visualSeed: number;
  readonly reducedMotion: boolean;
}

const DEFAULT_RENDER_CAPABILITIES: PerspectiveRenderCapabilities = Object.freeze({
  renderer: "canvas",
  highQualityFilters: false,
  resolution: 1,
  visualSeed: 0.417_239,
  reducedMotion: false,
});

export interface VisualNode {
  key: string;
  objectId: string;
  kind: string;
  container: Container;
  glow: Graphics;
  body: Graphics;
  detail: Graphics;
  interaction: Graphics;
  edit: Graphics;
}

interface ReusableLayerPool {
  readonly graphics: Graphics[];
  readonly texts: Text[];
}

const reusableLayerPools = new WeakMap<Container, ReusableLayerPool>();
const reusableDisplayObjects = new WeakSet<Graphics | Text>();
const MAX_REUSABLE_LAYER_ITEMS = 384;

function reusableLayerPool(layer: Container): ReusableLayerPool {
  let pool = reusableLayerPools.get(layer);
  if (!pool) {
    pool = { graphics: [], texts: [] };
    reusableLayerPools.set(layer, pool);
  }
  return pool;
}

function resetDisplayObject(displayObject: Graphics | Text): void {
  displayObject.removeAllListeners();
  displayObject.eventMode = "none";
  displayObject.cursor = "default";
  displayObject.hitArea = null;
  displayObject.visible = true;
  displayObject.alpha = 1;
  displayObject.position.set(0, 0);
  displayObject.pivot.set(0, 0);
  displayObject.scale.set(1, 1);
  displayObject.rotation = 0;
}

function trimReusableItems<T extends Graphics | Text>(items: T[]): void {
  if (items.length <= MAX_REUSABLE_LAYER_ITEMS) return;
  items.splice(0, items.length - MAX_REUSABLE_LAYER_ITEMS)
    .forEach((item) => item.destroy({ children: true }));
}

export function createEditorLayers(
  palette: CanvasPalette = PERSPECTIVE_THEME,
  capabilities: PerspectiveRenderCapabilities = DEFAULT_RENDER_CAPABILITIES,
): EditorLayers {
  return {
    playfieldRoot: new Container(),
    viewportMask: new Graphics(),
    palette: createCanvasPalette(palette),
    capabilities: Object.freeze({ ...capabilities }),
    managedFilters: [],
    managedSurfaceMaterials: [],
    atmosphere: new Container(),
    trackGlow: new Container(),
    track: new Container(),
    surfaceHighlight: new Container(),
    skyHorizontalGrid: new Container(),
    grid: new Container(),
    bodies: new Container(),
    skyArea: new Container(),
    notes: new Container(),
    events: new Container(),
    edit: new Container(),
    overlay: new Container(),
  };
}

export function addEditorLayers(stage: Container, layers: EditorLayers): void {
  stage.addChild(layers.playfieldRoot, layers.viewportMask);
  layers.playfieldRoot.mask = layers.viewportMask;
  layers.viewportMask.eventMode = "none";
  layers.playfieldRoot.addChild(
    layers.atmosphere,
    layers.trackGlow,
    layers.track,
    layers.surfaceHighlight,
    layers.skyHorizontalGrid,
    layers.grid,
    layers.bodies,
    layers.skyArea,
    layers.notes,
    layers.events,
    layers.edit,
    layers.overlay,
  );
}

export function destroyManagedFilters(layers: EditorLayers): void {
  layers.managedSurfaceMaterials.splice(0).forEach((material) => material.destroy());
  layers.atmosphere.filters = null;
  layers.trackGlow.filters = null;
  layers.surfaceHighlight.filters = null;
  layers.managedFilters.splice(0).forEach((filter) => filter.destroy());
  for (const layer of [
    layers.atmosphere,
    layers.trackGlow,
    layers.track,
    layers.surfaceHighlight,
    layers.skyHorizontalGrid,
    layers.grid,
    layers.events,
    layers.overlay,
  ]) {
    const pool = reusableLayerPools.get(layer);
    pool?.graphics.splice(0).forEach((graphic) => graphic.destroy({ children: true }));
    pool?.texts.splice(0).forEach((label) => label.destroy({ children: true }));
    reusableLayerPools.delete(layer);
  }
}

/** Ends the current frame for a transient layer and retains bounded reusable primitives. */
export function beginReusableLayer(layer: Container): void {
  const pool = reusableLayerPool(layer);
  for (const child of layer.removeChildren()) {
    if (child instanceof Graphics && reusableDisplayObjects.has(child)) {
      child.clear();
      resetDisplayObject(child);
      pool.graphics.push(child);
    } else if (child instanceof Text && reusableDisplayObjects.has(child)) {
      resetDisplayObject(child);
      pool.texts.push(child);
    } else {
      child.destroy({ children: true });
    }
  }
  trimReusableItems(pool.graphics);
  trimReusableItems(pool.texts);
}

export function clearLayer(layer: Container): void {
  beginReusableLayer(layer);
}

export function acquireGraphics(layer: Container): Graphics {
  const graphic = reusableLayerPool(layer).graphics.pop() ?? new Graphics();
  resetDisplayObject(graphic);
  graphic.clear();
  reusableDisplayObjects.add(graphic);
  layer.addChild(graphic);
  return graphic;
}

export function acquireText(layer: Container): Text {
  const label = reusableLayerPool(layer).texts.pop() ?? new Text({ text: "" });
  resetDisplayObject(label);
  label.anchor.set(0, 0);
  reusableDisplayObjects.add(label);
  layer.addChild(label);
  return label;
}

export function flatten(points: PerspectivePoint[]): number[] {
  return points.flatMap((point) => [point.x, point.y]);
}

const OVERLAY_FONT = "Inter Variable, Segoe UI, Microsoft YaHei UI, sans-serif";

export function addText(
  layer: Container,
  text: string,
  x: number,
  y: number,
  size = 10,
  color = 0x8e9bb5,
): Text {
  const label = acquireText(layer);
  label.text = text;
  label.style = {
    fill: color,
    fontFamily: OVERLAY_FONT,
    fontSize: size,
    fontWeight: "600",
  };
  label.position.set(Math.round(x), Math.round(y));
  return label;
}

export function addEventLabel(
  layer: Container,
  text: string,
  x: number,
  timeY: number,
  color: number,
  strokeColor = PERSPECTIVE_THEME.background,
): void {
  const label = acquireText(layer);
  label.text = text;
  label.style = {
    fill: color,
    fontFamily: OVERLAY_FONT,
    fontSize: 10,
    fontWeight: "700",
    stroke: { color: strokeColor, width: 3 },
  };
  const placeAbove = timeY >= 22;
  label.anchor.set(0.5, placeAbove ? 1 : 0);
  label.position.set(x, timeY + (placeAbove ? -10 : 10));
  label.eventMode = "none";
}

export function inView(depth: number): boolean {
  return depth >= 0 && depth <= 1;
}

export function groundRibbon(
  layout: ReturnType<typeof createPerspectiveLayout>,
  laneStart: number,
  laneSpan: number,
  nearDepth: number,
  farDepth: number,
): PerspectivePoint[] {
  return [
    ...groundSpanPoints(layout, laneStart, laneSpan, nearDepth),
    ...groundSpanPoints(layout, laneStart, laneSpan, farDepth).reverse(),
  ];
}

export function line(graphic: Graphics, points: PerspectivePoint[]): Graphics {
  if (points.length === 0) return graphic;
  graphic.moveTo(points[0].x, points[0].y);
  for (let index = 1; index < points.length; index += 1) {
    graphic.lineTo(points[index].x, points[index].y);
  }
  return graphic;
}

export function makeGradient(start: number, end: number): FillGradient {
  return new FillGradient({
    type: "linear",
    start: { x: 0, y: 1 },
    end: { x: 0, y: 0 },
    colorStops: [
      { offset: 0, color: start },
      { offset: 1, color: end },
    ],
    textureSpace: "local",
  });
}
