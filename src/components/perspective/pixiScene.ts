import {
  Container,
  FillGradient,
  Graphics,
  Text,
} from "pixi.js";
import {
  createPerspectiveLayout,
  groundSpanPoints,
  type PerspectivePoint,
} from "../../core";
import { PERSPECTIVE_THEME } from "./perspectiveTheme";

export interface EditorLayers {
  track: Container;
  surfaceHighlight: Container;
  grid: Container;
  bodies: Container;
  skyArea: Container;
  notes: Container;
  events: Container;
  edit: Container;
  overlay: Container;
}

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

export function createEditorLayers(): EditorLayers {
  return {
    track: new Container(),
    surfaceHighlight: new Container(),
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
  stage.addChild(
    layers.track,
    layers.surfaceHighlight,
    layers.grid,
    layers.bodies,
    layers.skyArea,
    layers.notes,
    layers.events,
    layers.edit,
    layers.overlay,
  );
}

export function clearLayer(layer: Container): void {
  layer.removeChildren().forEach((child) => child.destroy({ children: true }));
}

export function flatten(points: PerspectivePoint[]): number[] {
  return points.flatMap((point) => [point.x, point.y]);
}

export function addText(
  layer: Container,
  text: string,
  x: number,
  y: number,
  size = 10,
  color = 0x8e9bb5,
): void {
  const label = new Text({
    text,
    style: {
      fill: color,
      fontFamily: "Segoe UI, Microsoft YaHei UI, sans-serif",
      fontSize: size,
      fontWeight: "600",
    },
  });
  label.position.set(x, y);
  layer.addChild(label);
}

export function addEventLabel(
  layer: Container,
  text: string,
  x: number,
  timeY: number,
  color: number,
): void {
  const label = new Text({
    text,
    style: {
      fill: color,
      fontFamily: "Segoe UI, Microsoft YaHei UI, sans-serif",
      fontSize: 8,
      fontWeight: "700",
      stroke: { color: PERSPECTIVE_THEME.background, width: 3 },
    },
  });
  const placeAbove = timeY >= 22;
  label.anchor.set(0.5, placeAbove ? 1 : 0);
  label.position.set(x, timeY + (placeAbove ? -10 : 10));
  label.eventMode = "none";
  layer.addChild(label);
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
