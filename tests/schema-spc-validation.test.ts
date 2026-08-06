import { describe, expect, it } from "vitest";
import {
  createEmptyProject,
  exportSpc,
  parseProjectBundle,
  parseSpc,
  stringifyProjectBundle,
  validateChart,
} from "../src/core";

describe("project JSON", () => {
  it("round-trips a complete four-chart bundle", () => {
    const original = createEmptyProject("Round trip");
    original.charts.ultimate.notes.push({
      id: "tap",
      type: "tap",
      timeUs: -125_000,
      laneStart: 2,
      laneSpan: 1,
    });

    const reopened = parseProjectBundle(JSON.parse(stringifyProjectBundle(original)));
    expect(reopened).toEqual(original);
  });

  it("reports the exact invalid field path through Zod", () => {
    const broken = createEmptyProject();
    broken.charts.minimal.baseTiming.bpmMicro = 0;
    expect(() => parseProjectBundle(broken)).toThrow(/bpmMicro/);
  });

  it("rejects future schemas before interpreting their fields", () => {
    const future = createEmptyProject() as unknown as { manifest: { schemaVersion: number } };
    future.manifest.schemaVersion = 2;
    expect(() => parseProjectBundle(future)).toThrow(/newer than this editor supports/);
  });
});

describe("experimental synthetic SPC adapter", () => {
  const synthetic = [
    "chart(170,4)",
    "tap(100,1,1)",
    "hold(200,2,2,600)",
    "flick(300,1,2,1,16)",
    "skyarea(400,2,4,1,3,4,1,1,2,600,7)",
    "bpm(1000,200,3,1)",
    "track(1200,1.25)",
    "lane(1400,5,0)",
  ].join("\n");

  it("parses all supported command families", () => {
    const { chart, warnings } = parseSpc(synthetic);
    expect(warnings).toEqual([]);
    expect(chart.notes.map((note) => note.type)).toEqual(["tap", "hold", "flick", "field"]);
    expect(chart.events.map((event) => event.type)).toEqual(["tempo", "scroll-speed", "lane-visibility"]);
  });

  it("exports and reparses without losing chart semantics", () => {
    const first = parseSpc(synthetic).chart;
    const exported = exportSpc(first);
    const second = parseSpc(exported.text).chart;

    expect(exported.warnings).toEqual([]);
    expect(second.notes.map((note) => note.type)).toEqual(first.notes.map((note) => note.type));
    expect(second.events.map((event) => event.type)).toEqual(first.events.map((event) => event.type));
    expect(second.baseTiming.bpmMicro).toBe(first.baseTiming.bpmMicro);
  });
});

describe("chart validation", () => {
  it("warns for non-FORBIDDEN spans and rejects invalid side spans", () => {
    const bundle = createEmptyProject();
    const chart = bundle.charts.minimal;
    chart.notes.push({ id: "span", type: "tap", timeUs: 0, laneStart: 0, laneSpan: 2 });
    const codes = validateChart(chart).map((issue) => issue.code);

    expect(codes).toContain("lane.side-span");
    expect(codes).toContain("difficulty.span");
    expect(codes).toContain("difficulty.lane");
  });
});
