import { describe, expect, it } from "vitest";
import { workspaceLayout } from "../src/components/workspace/layout";

describe("studio workspace sizes", () => {
  it("keeps enough space for the stage without overwriting a larger display's preference", () => {
    const preferences = { inspectorWidth: 470, timelineHeight: 424 };
    const compact = workspaceLayout(1140, 640, preferences);
    expect(1140 - 72 - compact.inspector.size).toBeGreaterThanOrEqual(640);
    expect(640 - 122 - compact.timeline.size).toBeGreaterThanOrEqual(260);
    const desktop = workspaceLayout(1920, 1080, preferences);
    expect(desktop.inspector.size).toBe(470);
    expect(desktop.timeline.size).toBe(424);
    expect(workspaceLayout(960, 640, {})).toMatchObject({ inspectorDrawer: true, toolsDrawer: true });
    expect(workspaceLayout(1024, 768, {})).toMatchObject({ inspectorDrawer: true, toolsDrawer: false });
    expect(workspaceLayout(1280, 720, {})).toMatchObject({ inspectorDrawer: false, toolsDrawer: false });
  });
});
