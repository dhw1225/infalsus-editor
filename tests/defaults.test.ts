import { afterEach, describe, expect, it, vi } from "vitest";
import { createId } from "../src/core";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("core identifiers", () => {
  it("remain unique with fixed time and randomness without Web Crypto", () => {
    const randomUuid = vi.fn(() => {
      throw new Error("core must not call Web Crypto");
    });
    vi.stubGlobal("crypto", { randomUUID: randomUuid });
    vi.spyOn(Date, "now").mockReturnValue(123_456_789);
    vi.spyOn(Math, "random").mockReturnValue(0.5);

    const ids = Array.from({ length: 1_000 }, () => createId());

    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.every((id) => id.startsWith("id-"))).toBe(true);
    expect(randomUuid).not.toHaveBeenCalled();
  });
});
