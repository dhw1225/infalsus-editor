import { describe, expect, it } from "vitest";
import {
  parsePerspectiveVisualTestConfig,
} from "../src/components/perspective/visualTestConfig";

describe("parsePerspectiveVisualTestConfig", () => {
  it("stays disabled unless the explicit visual-test flag is present", () => {
    expect(parsePerspectiveVisualTestConfig("")).toBeUndefined();
    expect(parsePerspectiveVisualTestConfig("?renderer=canvas")).toBeUndefined();
  });

  it("provides deterministic defaults", () => {
    expect(parsePerspectiveVisualTestConfig("?visual-test=1")).toEqual({
      enabled: true,
      renderer: undefined,
      timeUs: undefined,
      seed: 0.417_239,
      resolution: 1,
    });
  });

  it("normalizes supported renderer, time, seed, and resolution overrides", () => {
    expect(parsePerspectiveVisualTestConfig(
      "?visual-test=1&renderer=webgl&visual-time-us=1234.6&visual-seed=0.25&visual-resolution=9",
    )).toEqual({
      enabled: true,
      renderer: "webgl",
      timeUs: 1_235,
      seed: 0.25,
      resolution: 2,
    });

    expect(parsePerspectiveVisualTestConfig(
      "?visual-test=1&renderer=unknown&visual-time-us=-40&visual-resolution=0.1",
    )).toMatchObject({
      renderer: undefined,
      timeUs: 0,
      resolution: 0.5,
    });
  });
});
