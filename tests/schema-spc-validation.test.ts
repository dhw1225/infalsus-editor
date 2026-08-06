import { describe, expect, it } from "vitest";
import {
  createEmptyProject,
  createEmptyChart,
  exportSpc,
  parseProjectBundle,
  parseSpc,
  stringifyProjectBundle,
  validateChart,
} from "../src/core";

describe("project JSON", () => {
  it("round-trips a selected-difficulty bundle", () => {
    const original = createEmptyProject("ultimate", "10+", "Round trip");
    original.charts.ultimate!.notes.push({
      id: "tap",
      type: "tap",
      timeUs: -125_000,
      laneStart: 2,
      laneSpan: 1,
    });

    const reopened = parseProjectBundle(JSON.parse(stringifyProjectBundle(original)));
    expect(reopened).toEqual(original);
    expect(reopened.manifest.charts.map((item) => item.difficulty)).toEqual(["ultimate"]);
    expect(reopened.charts.ultimate?.level).toBe("10+");
  });

  it("supports multiple selected difficulties and an empty level", () => {
    const project = createEmptyProject("minimal", "");
    project.charts.forbidden = createEmptyChart("forbidden", 170, "任意文本");
    project.manifest.charts.push({
      difficulty: "forbidden",
      chartFile: "charts/forbidden.ifchart.json",
    });

    const reopened = parseProjectBundle(JSON.parse(stringifyProjectBundle(project)));
    expect(reopened.charts.minimal?.level).toBe("");
    expect(reopened.charts.forbidden?.level).toBe("任意文本");
    expect(reopened.charts.evolved).toBeUndefined();
  });

  it("reports the exact invalid field path through Zod", () => {
    const broken = createEmptyProject();
    broken.charts.minimal!.baseTiming.bpmMicro = 0;
    expect(() => parseProjectBundle(broken)).toThrow(/bpmMicro/);
  });

  it("rejects empty, duplicate, and inconsistent chart collections", () => {
    const empty = createEmptyProject();
    empty.manifest.charts = [];
    empty.charts = {};
    expect(() => parseProjectBundle(empty)).toThrow();

    const duplicate = createEmptyProject();
    duplicate.manifest.charts.push({
      difficulty: "minimal",
      chartFile: "charts/duplicate.ifchart.json",
    });
    expect(() => parseProjectBundle(duplicate)).toThrow(/重复引用/);

    const mismatch = createEmptyProject();
    mismatch.charts.minimal!.difficulty = "evolved";
    expect(() => parseProjectBundle(mismatch)).toThrow(/必须与键/);
  });

  it("rejects future schemas before interpreting their fields", () => {
    const future = createEmptyProject() as unknown as { manifest: { schemaVersion: number } };
    future.manifest.schemaVersion = 2;
    expect(() => parseProjectBundle(future)).toThrow(/newer than this editor supports/);
  });

  it("rejects non-positive scroll multipliers", () => {
    const broken = createEmptyProject();
    broken.charts.minimal!.events.push({
      id: "stopped",
      type: "scroll-speed",
      timeUs: 250_000,
      multiplierMicro: 0,
    });
    expect(() => parseProjectBundle(broken)).toThrow(/流速倍率必须大于 0/);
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

  it("rejects zero and negative native track speeds", () => {
    expect(() => parseSpc("chart(170,4)\ntrack(1200,0)")).toThrow(/1200 ms：0/);
    expect(() => parseSpc("chart(170,4)\ntrack(900,-1.5)")).toThrow(/900 ms：-1.5/);
  });
});

describe("chart validation", () => {
  it("warns for non-FORBIDDEN spans and rejects invalid side spans", () => {
    const bundle = createEmptyProject();
    const chart = bundle.charts.minimal!;
    chart.notes.push({ id: "span", type: "tap", timeUs: 0, laneStart: 0, laneSpan: 2 });
    const codes = validateChart(chart).map((issue) => issue.code);

    expect(codes).toContain("lane.side-span");
    expect(codes).toContain("difficulty.span");
    expect(codes).toContain("difficulty.lane");
  });

  it("accepts a single-width note on the right side lane", () => {
    const bundle = createEmptyProject("ultimate");
    const chart = bundle.charts.ultimate!;
    chart.notes.push({ id: "right-side", type: "tap", timeUs: 0, laneStart: 5, laneSpan: 1 });
    const codes = validateChart(chart).map((issue) => issue.code);

    expect(codes).not.toContain("lane.range");
    expect(codes).not.toContain("lane.side-span");
    expect(codes).not.toContain("lane.floor-span");
  });
});
