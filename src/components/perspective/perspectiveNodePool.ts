import { Container, Graphics } from "pixi.js";
import type { VisualNode } from "./pixiScene";

export class PerspectiveNodePool {
  private readonly visibleKeys = new Set<string>();

  constructor(
    private readonly nodes: Map<string, VisualNode>,
    private readonly maxRetainedNodes = 768,
  ) {
    for (const node of nodes.values()) node.container.visible = false;
  }

  acquire(
    key: string,
    objectId: string,
    kind: string,
    parent: Container,
    _label: string,
  ): VisualNode {
    this.visibleKeys.add(key);
    let node = this.nodes.get(key);
    if (!node) {
      const reusableEntry = Array.from(this.nodes.entries()).find(([, candidate]) => (
        !candidate.container.visible && candidate.kind === kind
      ));
      if (reusableEntry) {
        const [previousKey, reusableNode] = reusableEntry;
        this.nodes.delete(previousKey);
        node = reusableNode;
        node.key = key;
        node.objectId = objectId;
        this.nodes.set(key, node);
      }
    }
    if (!node || node.kind !== kind) {
      if (node) {
        node.container.destroy({ children: true });
        this.nodes.delete(key);
      }
      const container = new Container();
      const glow = new Graphics();
      const body = new Graphics();
      const detail = new Graphics();
      const interaction = new Graphics();
      const edit = new Graphics();
      // Decorative graphics must not intercept the hit before the interaction
      // graphic, especially when distant note outlines are thinner than a pixel.
      for (const decoration of [glow, body, detail, edit]) decoration.eventMode = "none";
      container.addChild(glow, body, detail, interaction, edit);
      interaction.eventMode = "static";
      interaction.cursor = "pointer";
      node = { key, objectId, kind, container, glow, body, detail, interaction, edit };
      this.nodes.set(key, node);
    }
    node.key = key;
    node.objectId = objectId;
    node.container.visible = true;
    if (node.container.parent !== parent) parent.addChild(node.container);
    node.glow.clear();
    node.body.clear();
    node.detail.clear();
    node.interaction.clear();
    node.interaction.hitArea = null;
    node.edit.clear();
    node.interaction.removeAllListeners();
    node.interaction.eventMode = "static";
    node.interaction.cursor = "pointer";
    return node;
  }

  releaseInvisible(): void {
    for (const [key, node] of this.nodes) {
      node.container.visible = this.visibleKeys.has(key);
    }
    if (this.nodes.size <= this.maxRetainedNodes) return;
    for (const [key, node] of this.nodes) {
      if (node.container.visible) continue;
      node.container.destroy({ children: true });
      this.nodes.delete(key);
      if (this.nodes.size <= this.maxRetainedNodes) break;
    }
  }
}
