import { describe, expect, it } from "vitest";
import reference from "./fixtures/physical-camera-screenshot.json";
import { evaluatePlayfieldReference } from "./helpers/playfieldReference";

describe("independent gameplay screenshot geometry", () => {
  it("places readable reference lines and anchors within one percent of the content frame", () => {
    const results = evaluatePlayfieldReference(reference.contentRect);
    for (const measurement of reference.measurements) {
      const actual = results.values[measurement.id];
      const extent = measurement.axis === "x" ? reference.contentRect.width : reference.contentRect.height;
      expect(Math.abs(actual - measurement.observed) / extent, measurement.label).toBeLessThan(0.01);
    }
  });
});
