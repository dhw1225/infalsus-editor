import {
  rectangleIntersectsPolygon,
  type PerspectivePoint,
} from "../../core";

export interface ScreenSelectionRectangle {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export class PerspectiveSelectionRegistry {
  private readonly shapes = new Map<string, PerspectivePoint[][]>();

  register(id: string, polygon: PerspectivePoint[]): void {
    const objectShapes = this.shapes.get(id) ?? [];
    objectShapes.push(polygon);
    this.shapes.set(id, objectShapes);
  }

  intersectingIds(
    objectIds: readonly string[],
    rectangle: ScreenSelectionRectangle,
  ): string[] {
    return objectIds.filter((id) => (
      (this.shapes.get(id) ?? []).some((polygon) => rectangleIntersectsPolygon(rectangle, polygon))
    ));
  }
}
