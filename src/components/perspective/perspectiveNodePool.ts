import { Container, Graphics } from "pixi.js";
import type { PerspectivePoint } from "../../core";
import { flatten, line, type VisualNode } from "./pixiScene";
import { PERSPECTIVE_THEME as THEME } from "./perspectiveTheme";

export class PerspectiveNodePool {
  private readonly visibleKeys = new Set<string>();

  constructor(private readonly nodes: Map<string, VisualNode>) {}

  acquire(
    key: string,
    objectId: string,
    kind: string,
    parent: Container,
    _label: string,
  ): VisualNode {
    this.visibleKeys.add(key);
    let node = this.nodes.get(key);
    if (!node || node.kind !== kind) {
      node?.container.destroy({ children: true });
      const container = new Container();
      const glow = new Graphics();
      const body = new Graphics();
      const detail = new Graphics();
      const interaction = new Graphics();
      const edit = new Graphics();
      container.addChild(glow, body, detail, interaction, edit);
      interaction.eventMode = "static";
      interaction.cursor = "pointer";
      node = { key, objectId, kind, container, glow, body, detail, interaction, edit };
      this.nodes.set(key, node);
    }
    if (node.container.parent !== parent) parent.addChild(node.container);
    node.glow.clear();
    node.body.clear();
    node.detail.clear();
    node.interaction.clear();
    node.edit.clear();
    node.interaction.removeAllListeners();
    node.interaction.eventMode = "static";
    node.interaction.cursor = "pointer";
    return node;
  }

  decorateSelection(
    node: VisualNode,
    points: PerspectivePoint[],
    selected: ReadonlySet<string>,
    hoveredId?: string,
    closed = true,
  ): void {
    if (hoveredId !== node.objectId && !selected.has(node.objectId)) return;
    if (closed) node.edit.poly(flatten(points));
    else line(node.edit, points);
    node.edit.stroke({
      color: selected.has(node.objectId) ? THEME.selected : THEME.hovered,
      alpha: selected.has(node.objectId) ? 0.98 : 0.78,
      width: selected.has(node.objectId) ? 2.2 : 1.4,
    });
  }

  releaseInvisible(): void {
    for (const [key, node] of this.nodes) {
      if (this.visibleKeys.has(key)) continue;
      node.container.destroy({ children: true });
      this.nodes.delete(key);
    }
  }
}
