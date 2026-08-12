import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CurrentTimeField } from "../src/components/Toolbar";
import { setPlaybackPositionUs } from "../src/store/playbackPositionStore";

function changeInput(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("CurrentTimeField", () => {
  const containers: HTMLDivElement[] = [];

  afterEach(() => {
    containers.splice(0).forEach((container) => container.remove());
    setPlaybackPositionUs(0);
  });

  it("follows external seeks except while the focused draft is dirty", async () => {
    setPlaybackPositionUs(0);
    const container = document.createElement("div");
    containers.push(container);
    document.body.appendChild(container);
    const root = createRoot(container);
    const onSeek = vi.fn();
    await act(async () => root.render(createElement(CurrentTimeField, { onSeek })));
    const input = container.querySelector("input")!;

    await act(async () => setPlaybackPositionUs(250_000));
    expect(input.value).toBe("0.250");

    await act(async () => {
      input.focus();
      changeInput(input, "9.999");
    });
    await act(async () => setPlaybackPositionUs(750_000));
    expect(input.value).toBe("9.999");

    await act(async () => input.blur());
    expect(onSeek).toHaveBeenCalledWith(9_999_000);
    await act(async () => root.unmount());
  });
});
