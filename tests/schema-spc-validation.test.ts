import { describe, expect, it } from "vitest";
import {
  createEmptyProject,
  exportNativeChart,
  nativeFlickDirectionCode,
  parseDesktopProjectSource,
  parseNativeChart,
  parseNativeProject,
  parsePortableProject,
  parseProjectBundle,
  rational,
  rationalToNumber,
  rationalWithDenominator,
  serializeNativeProject,
  serializePortableProject,
  stringifyProjectBundle,
  validateChart,
} from "../src/core";

describe("v2 project schema", () => {
  it("round-trips a selected-difficulty internal bundle", () => {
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

  it("requires v2 manifest levels and rejects future schemas", () => {
    const future = createEmptyProject() as unknown as { manifest: { schemaVersion: number } };
    future.manifest.schemaVersion = 3;
    expect(() => parseProjectBundle(future)).toThrow(/newer than this editor supports/);

    const missingLevel = createEmptyProject();
    const reference = missingLevel.manifest.charts[0] as unknown as Record<string, unknown>;
    delete reference.level;
    expect(() => parseProjectBundle(missingLevel)).toThrow(/level/);
  });

  it("rejects invalid chart collections and non-positive values", () => {
    const duplicate = createEmptyProject();
    duplicate.manifest.charts.push({
      difficulty: "minimal",
      chartFile: "duplicate.spc",
      level: "",
      editorExtensions: { offsetUs: 0, laneVisibility: [] },
    });
    expect(() => parseProjectBundle(duplicate)).toThrow(/Duplicate chart reference/);

    const broken = createEmptyProject();
    broken.charts.minimal!.baseTiming.bpmMicro = 0;
    expect(() => parseProjectBundle(broken)).toThrow(/bpmMicro/);

    const stopped = createEmptyProject();
    stopped.charts.minimal!.events.push({
      id: "stopped",
      type: "scroll-speed",
      timeUs: 250_000,
      multiplierMicro: 0,
    });
    expect(() => parseProjectBundle(stopped)).toThrow(/multiplierMicro/);
  });

  it("rejects unsafe integer tails and Windows-insensitive project file conflicts", () => {
    const holdOverflow = createEmptyProject();
    holdOverflow.charts.minimal!.notes.push({
      id: "overflow",
      type: "hold",
      timeUs: Number.MAX_SAFE_INTEGER - 10,
      durationUs: 11,
      laneStart: 2,
      laneSpan: 1,
    });
    expect(() => parseProjectBundle(holdOverflow)).toThrow(/safe integer precision/);

    const chartCollision = createEmptyProject();
    chartCollision.manifest.charts.push({
      difficulty: "ultimate",
      chartFile: "MINIMAL.SPC",
      level: "",
    });
    chartCollision.charts.ultimate = {
      ...structuredClone(chartCollision.charts.minimal!),
      chartId: "ultimate",
      difficulty: "ultimate",
    };
    expect(() => parseProjectBundle(chartCollision)).toThrow(/collide on Windows/);

    const reservedAsset = createEmptyProject();
    reservedAsset.manifest.assets.audio = "PROJECT.IFPROJ.JSON";
    expect(() => parseProjectBundle(reservedAsset)).toThrow(/collide on Windows/);

    const invalidName = createEmptyProject();
    invalidName.manifest.assets.jacket = "CON.webp";
    expect(() => parseProjectBundle(invalidName)).toThrow(/valid Windows direct children/);
  });
});

describe("native chart text", () => {
  const synthetic = [
    "chart(170,0.5)",
    "tap(100,2,3)",
    "hold(200,2,2,600)",
    "flick(300,1,2,1,16)",
    "skyarea(400,2,4,1,3,4,1,1,2,600,7)",
    "bpm(1000,200,3)",
    "bpm(1200,210,4)",
    "bpm(1400,220,7)",
    "lane(1500,2,0)",
    "track(1600,1.25)",
  ].join("\n");

  it("maps tap width/key and parses every supported native command", () => {
    const { chart, warnings } = parseNativeChart(synthetic);
    expect(warnings).toEqual([]);
    expect(chart.notes.map((note) => note.type)).toEqual(["tap", "hold", "flick", "field"]);
    expect(chart.events.map((event) => event.type)).toEqual([
      "tempo",
      "tempo",
      "tempo",
      "lane-visibility",
      "scroll-speed",
    ]);
    expect(chart.events.find((event) => event.type === "lane-visibility")).toMatchObject({
      timeUs: 1_500_000,
      lane: 2,
      enabled: false,
    });
    expect(chart.notes[0]).toMatchObject({ laneStart: 3, laneSpan: 2 });
    expect(chart.baseTiming.beats).toEqual({ numerator: 1, denominator: 2 });
    expect(chart.events.filter((event) => event.type === "tempo").map((event) => event.beats)).toEqual([
      { numerator: 3, denominator: 1 },
      { numerator: 4, denominator: 1 },
      { numerator: 7, denominator: 1 },
    ]);
    const skyArea = chart.notes.find((note) => note.type === "field");
    expect(skyArea?.type === "field" && skyArea.segments[0]).toMatchObject({
      leftEasing: "ease-out",
      rightEasing: "ease-in",
    });
  });

  it("exports edited Flick directions instead of stale imported native codes", () => {
    const source = [
      "chart(170,4)",
      "hold(124507,5,1,327)",
      "flick(124507,23,32,14,4)",
      "flick(124616,51,64,18,4)",
      "flick(124725,51,64,18,4)",
      "flick(124835,51,64,18,4)",
    ].join("\n");
    const parsed = parseNativeChart(source);
    expect(parsed.warnings).toEqual([]);
    const flicks = parsed.chart.notes.filter((note) => note.type === "flick");
    expect(flicks).toHaveLength(4);
    for (const index of [1, 3]) {
      const flick = flicks[index];
      if (!flick || flick.type !== "flick") throw new Error("Expected Flick note");
      flick.direction = "left";
    }

    const exported = exportNativeChart(parsed.chart);
    expect(exported.text).toContain("flick(124507,23,32,14,4)");
    expect(exported.text).toContain("flick(124616,51,64,18,16)");
    expect(exported.text).toContain("flick(124725,51,64,18,4)");
    expect(exported.text).toContain("flick(124835,51,64,18,16)");
    expect(parseNativeChart(exported.text).chart.notes
      .filter((note) => note.type === "flick")
      .map((note) => note.type === "flick" ? note.direction : undefined))
      .toEqual(["right", "left", "right", "left"]);
  });

  it("preserves unknown native direction codes only while their inferred direction remains", () => {
    expect(nativeFlickDirectionCode("right", 99)).toBe(99);
    expect(nativeFlickDirectionCode("left", 99)).toBe(16);
    expect(nativeFlickDirectionCode("left", 16)).toBe(16);
    expect(nativeFlickDirectionCode("right", 16)).toBe(4);

    const parsed = parseNativeChart("chart(170,4)\nflick(100,16,32,8,99)");
    expect(parsed.warnings).toEqual([
      "Flick direction code 99 is not documented; inferred as right",
    ]);
    const flick = parsed.chart.notes[0];
    if (!flick || flick.type !== "flick") throw new Error("Expected Flick note");
    expect(exportNativeChart(parsed.chart).text).toContain("flick(100,2,4,1,99)");
    flick.direction = "left";
    expect(exportNativeChart(parsed.chart).text).toContain("flick(100,2,4,1,16)");
  });

  it("exports exact decimal beats and reparses native text", () => {
    const first = parseNativeChart(synthetic).chart;
    const exported = exportNativeChart(first);
    expect(exported.warnings).toEqual([]);
    expect(exported.text).toContain("chart(170.00,0.50)");
    expect(exported.text).toContain("bpm(1000,200.00,3.00)");
    expect(exported.text).toContain("bpm(1200,210.00,4.00)");
    expect(exported.text).toContain("bpm(1400,220.00,7.00)");
    expect(exported.text).toContain("lane(1500,2,0)");
    expect(exported.text).toContain("tap(100,2,3)");

    const second = parseNativeChart(exported.text).chart;
    expect(second.baseTiming.beats).toEqual(first.baseTiming.beats);
    expect(second.events.filter((event) => event.type === "tempo").map((event) => event.beats))
      .toEqual(first.events.filter((event) => event.type === "tempo").map((event) => event.beats));
    expect(second.notes.map((note) => note.type)).toEqual(first.notes.map((note) => note.type));
  });

  it("writes BPM precision and beats with exactly two decimals", () => {
    const chart = createEmptyProject("minimal").charts.minimal!;
    chart.baseTiming.bpmMicro = 170_000_000;
    chart.events.push(
      {
        id: "tempo-one-decimal",
        type: "tempo",
        timeUs: 1_000_000,
        bpmMicro: 170_500_000,
        beats: { numerator: 4, denominator: 1 },
      },
      {
        id: "tempo-three-decimals",
        type: "tempo",
        timeUs: 2_000_000,
        bpmMicro: 170_125_000,
        beats: { numerator: 4, denominator: 1 },
      },
      {
        id: "track-keeps-fraction-digits",
        type: "scroll-speed",
        timeUs: 3_000_000,
        multiplierMicro: 1_500_000,
      },
    );

    const exported = exportNativeChart(chart);
    expect(exported.text).toContain("chart(170.00,4.00)");
    expect(exported.text).toContain("bpm(1000,170.50,4.00)");
    expect(exported.text).toContain("bpm(2000,170.125,4.00)");
    expect(exported.text).toContain("track(3000,1.5)");

    const reparsed = parseNativeChart(exported.text).chart;
    expect(reparsed.baseTiming.bpmMicro).toBe(chart.baseTiming.bpmMicro);
    expect(reparsed.events.filter((event) => event.type === "tempo").map((event) => event.bpmMicro))
      .toEqual([170_500_000, 170_125_000]);
  });

  it("writes whole track multipliers as float tokens", () => {
    const chart = createEmptyProject("minimal").charts.minimal!;
    chart.events.push(
      { id: "track-one", type: "scroll-speed", timeUs: 1_000_000, multiplierMicro: 1_000_000 },
      { id: "track-two", type: "scroll-speed", timeUs: 2_000_000, multiplierMicro: 2_000_000 },
      { id: "track-fine", type: "scroll-speed", timeUs: 3_000_000, multiplierMicro: 1_250_001 },
    );

    const exported = exportNativeChart(chart);
    expect(exported.warnings).toEqual([]);
    expect(exported.text).toContain("track(1000,1.0)\n");
    expect(exported.text).toContain("track(2000,2.0)\n");
    expect(exported.text).toContain("track(3000,1.250001)\n");

    const reparsed = parseNativeChart(exported.text);
    expect(reparsed.warnings).toEqual([]);
    expect(reparsed.chart.events.map((event) => (
      event.type === "scroll-speed" ? event.multiplierMicro : undefined
    ))).toEqual([1_000_000, 2_000_000, 1_250_001]);
  });

  it("rounds native beats to exactly two decimals and accepts padded input", () => {
    const parsed = parseNativeChart([
      "chart(170,4.125)",
      "bpm(1000,200,4.124)",
      "bpm(2000,200,4.25)",
    ].join("\n"));
    const exported = exportNativeChart(parsed.chart);

    expect(exported.text).toContain("chart(170.00,4.13)");
    expect(exported.text).toContain("bpm(1000,200.00,4.12)");
    expect(exported.text).toContain("bpm(2000,200.00,4.25)");
    expect(exported.warnings).toContain(
      "Tempo beats 1031/250 is not exactly representable as a native decimal; rounded to 4.12",
    );
    expect(exported.warnings).toContain(
      "Chart beats 33/8 is not exactly representable as a native decimal; rounded to 4.13",
    );

    const reparsed = parseNativeChart(exported.text).chart;
    expect(reparsed.baseTiming.beats).toEqual(rational(413, 100));
    expect(reparsed.events.filter((event) => event.type === "tempo").map((event) => event.beats))
      .toEqual([rational(103, 25), rational(17, 4)]);

    const paddedInput = parseNativeChart("chart(170,4.00)\nbpm(1000,200,0.50)").chart;
    expect(paddedInput.baseTiming.beats).toEqual(rational(4));
    expect(paddedInput.events.filter((event) => event.type === "tempo").map((event) => event.beats))
      .toEqual([rational(1, 2)]);
  });

  it("preserves unknown, malformed, and unsupported rows with warnings", () => {
    const input = [
      "chart(170,4)",
      "unknown(1,2)",
      "tap(100,not-a-number,2)",
      "lane(120,6,0)",
      "not a command",
    ].join("\n");
    const parsed = parseNativeChart(input);
    expect(parsed.warnings).toHaveLength(4);
    expect(parsed.chart.native?.unknownLines).toEqual([
      "unknown(1,2)",
      "tap(100,not-a-number,2)",
      "lane(120,6,0)",
      "not a command",
    ]);
    const exported = exportNativeChart(parsed.chart);
    expect(exported.text).toContain("unknown(1,2)");
    expect(exported.text).toContain("tap(100,not-a-number,2)");
    expect(exported.warnings).toContain("4 unknown or unsupported native lines were appended unchanged");
  });

  it("keeps empty numeric arguments verbatim instead of treating them as time, lane or coordinate zero", () => {
    const invalid = [
      "  tap(1000,1,)  # missing side", "tap(,1,2)", "hold(1000,   ,2,250);",
      "flick(1000,,10,2,4)", "flick(1000,5,10,2,)", "skyarea(1000,5,10,2,5,10,2,,0,250,7)",
      "lane(1000,1,)", "track(,1.25)", "bpm(,140,4)",
    ];
    const source = ["chart(120,4)", ...invalid, "tap( 0, 1, 0 )", "lane(0,0,0)"].join("\r\n");
    const parsed = parseNativeChart(source);
    expect(parsed.warnings).toHaveLength(invalid.length);
    expect(parsed.warnings.every((message) => message.includes("empty numeric argument"))).toBe(true);
    expect(parsed.chart.native?.unknownLines).toEqual(invalid);
    expect(parsed.chart.notes).toEqual([expect.objectContaining({ timeUs: 0, laneStart: 0, laneSpan: 1 })]);
    expect(parsed.chart.events).toEqual([expect.objectContaining({ timeUs: 0, lane: 0, enabled: false })]);
    const exported = exportNativeChart(parsed.chart);
    expect(exported.text.endsWith(invalid.join("\n") + "\n")).toBe(true);
    expect(parseNativeChart(exported.text).chart.native?.unknownLines).toEqual(invalid);
  });

  it.each(["chart(240,0)", "chart(240,-1)", "chart(240,4e1)", "chart(240, )"])(
    "does not apply any part of a rejected header %s", (invalid) => {
      const defaults = parseNativeChart("").chart.baseTiming;
      const alone = parseNativeChart(invalid);
      expect(alone.chart.baseTiming).toEqual(defaults);
      expect(alone.chart.native?.unknownLines).toEqual([invalid]);
      expect(alone.warnings).toContain("Native chart has no chart(bpm,beats) header; defaults were used");
      const valid = "chart(120,3.5)";
      const parsed = parseNativeChart([valid, invalid, "hold(1000,1,1,500)"].join("\n"));
      expect(parsed.warnings).toHaveLength(1);
      expect(parsed.chart.baseTiming).toEqual(parseNativeChart(valid).chart.baseTiming);
      expect(parsed.chart.native?.unknownLines).toEqual([invalid]);
      const reopened = parseNativeChart(exportNativeChart(parsed.chart).text);
      expect(reopened.chart.baseTiming).toEqual(parsed.chart.baseTiming);
      expect(reopened.chart.native?.unknownLines).toEqual([invalid]);
    });

  it("keeps strict native time and SkyArea group boundaries", () => {
    const input = [
      "chart(170,4)",
      "tap(100.5,1,2)",
      "lane(120,1,2)",
      "skyarea(400,2,4,1,3,4,1,1,2,600)",
    ].join("\n");
    const parsed = parseNativeChart(input);

    expect(parsed.warnings).toHaveLength(3);
    expect(parsed.chart.notes).toHaveLength(0);
    expect(parsed.chart.events).toHaveLength(0);
    expect(parsed.chart.native?.unknownLines).toEqual([
      "tap(100.5,1,2)",
      "lane(120,1,2)",
      "skyarea(400,2,4,1,3,4,1,1,2,600)",
    ]);
  });

  it("reparses the current native source for desktop and portable project loading", () => {
    const project = createEmptyProject("forbidden", "10", "Native source priority");
    const source = "chart(170,4)\nflick(124616,51,64,18,4)";
    const editedSource = "chart(170,4)\nflick(124616,51,64,18,16)";
    const manifestJson = JSON.stringify(project.manifest);

    const desktopBefore = parseDesktopProjectSource({
      manifestJson,
      charts: [{ difficulty: "forbidden", relativePath: "forbidden.spc", text: source }],
    }).bundle;
    const desktopAfter = parseDesktopProjectSource({
      manifestJson,
      charts: [{ difficulty: "forbidden", relativePath: "forbidden.spc", text: editedSource }],
    }).bundle;
    expect(desktopBefore.charts.forbidden?.notes[0]).toMatchObject({ direction: "right" });
    expect(desktopAfter.charts.forbidden?.notes[0]).toMatchObject({ direction: "left" });

    const portable = JSON.parse(serializePortableProject(desktopBefore).text);
    portable.charts.forbidden = editedSource;
    const portableAfter = parsePortableProject(portable).bundle;
    expect(portableAfter.charts.forbidden?.notes[0]).toMatchObject({ direction: "left" });
  });

  it("exports fixed-denominator SKY pairs through the existing native format", () => {
    const chart = createEmptyProject("minimal").charts.minimal!;
    chart.notes.push(
      {
        id: "fixed-flick",
        type: "flick",
        timeUs: 0,
        center: rationalWithDenominator(32, 64),
        width: rationalWithDenominator(15, 64),
        direction: "left",
      },
      {
        id: "fixed-field",
        type: "field",
        nativeGroupId: 3,
        segments: [{
          id: "fixed-segment",
          startUs: 100_000,
          endUs: 200_000,
          start: {
            center: rationalWithDenominator(32, 64),
            width: rationalWithDenominator(15, 64),
          },
          end: {
            center: rationalWithDenominator(40, 64),
            width: rationalWithDenominator(16, 64),
          },
          leftEasing: "linear",
          rightEasing: "linear",
        }],
      },
    );

    const exported = exportNativeChart(chart);
    expect(exported.text).toContain("flick(0,32,64,15,16)");
    expect(exported.text).toContain("skyarea(100,32,64,15,40,64,16,0,0,100,3)");
    expect(parseNativeChart(exported.text).chart.notes).toHaveLength(2);
  });

  it("caps native SKY denominators at the compact display limit", () => {
    const chart = createEmptyProject("minimal").charts.minimal!;
    const joined = { center: rational(172_839, 500_000), width: rational(1, 4) };
    chart.notes.push(
      { id: "exact-flick", type: "flick", timeUs: 0, center: rational(1, 3), width: rational(1, 7), direction: "left" },
      {
        id: "reduced-flick",
        type: "flick",
        timeUs: 100_000,
        center: rationalWithDenominator(32, 64),
        width: rational(1, 3),
        direction: "right",
      },
      {
        id: "fine-flick",
        type: "flick",
        timeUs: 200_000,
        center: rational(123_457, 1_000_000),
        width: rational(9, 50),
        direction: "left",
      },
      { id: "edge-flick", type: "flick", timeUs: 300_000, center: rational(1, 127), width: rational(1, 128), direction: "left" },
      {
        id: "fine-field",
        type: "field",
        nativeGroupId: 4,
        segments: [
          {
            id: "fine-first",
            startUs: 400_000,
            endUs: 500_000,
            start: { center: rational(70_001, 1_000_000), width: rational(70_001, 500_000) },
            end: joined,
            leftEasing: "linear",
            rightEasing: "linear",
          },
          {
            id: "fine-next",
            startUs: 500_000,
            endUs: 600_000,
            start: { center: { ...joined.center }, width: { ...joined.width } },
            end: { center: rational(929_999, 1_000_000), width: rational(70_001, 500_000) },
            leftEasing: "linear",
            rightEasing: "linear",
          },
        ],
      },
    );

    const exported = exportNativeChart(chart);
    expect(exported.text).toContain("flick(0,7,21,3,16)\n");
    expect(exported.text).toContain("flick(100,3,6,2,4)\n");
    expect(exported.text).toContain("flick(200,11,89,16,16)\n");
    expect(exported.text).toContain("flick(300,1,127,1,16)\n");
    expect(exported.text).toContain("skyarea(400,7,100,14,29,84,21,0,0,100,4)\n");
    expect(exported.text).toContain("skyarea(500,29,84,21,93,100,14,0,0,100,4)\n");
    expect(exported.warnings).toEqual([
      "6 Flick/SkyArea horizontal points need a native denominator above 128; exported the nearest values with a common denominator of at most 128 (largest boundary shift 0.000440)",
    ]);

    const reparsed = parseNativeChart(exported.text);
    expect(reparsed.warnings).toEqual([]);
    expect(validateChart(reparsed.chart).filter((issue) => issue.severity === "error")).toEqual([]);
    const reexported = exportNativeChart(reparsed.chart);
    expect(reexported.warnings).toEqual([]);
    expect(reexported.text).toBe(exported.text);
  });

  it("keeps approximated native SKY pairs inside the source constraints", () => {
    let seed = 0x5eed;
    const next = (limit: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % limit;
    };
    const chart = createEmptyProject("minimal").charts.minimal!;
    for (let index = 0; index < 400; index += 1) {
      const resolution = 1_000_000 + next(999_983);
      // The editor's minimum SKY width is 0.01.
      const minimumWidthUnits = Math.ceil(resolution / 100);
      const widthUnits = minimumWidthUnits + next(resolution - minimumWidthUnits + 1);
      const leftUnits = next(resolution - widthUnits + 1);
      const center = rational(2 * leftUnits + widthUnits, 2 * resolution);
      const width = rational(widthUnits, resolution);
      chart.notes.push({ id: `sample-${index}`, type: "flick", timeUs: index * 1_000, center, width, direction: "right" });
    }

    const exported = exportNativeChart(chart);
    const reparsed = parseNativeChart(exported.text).chart;
    expect(reparsed.notes).toHaveLength(chart.notes.length);
    expect(validateChart(reparsed).filter((issue) => issue.severity === "error")).toEqual([]);
    for (const line of exported.text.split("\n").filter((row) => row.startsWith("flick("))) {
      const [, , denominator] = line.slice("flick(".length, -1).split(",").map(Number);
      expect(denominator).toBeGreaterThanOrEqual(1);
      expect(denominator).toBeLessThanOrEqual(128);
    }
    reparsed.notes.forEach((note, index) => {
      const source = chart.notes[index];
      if (note.type !== "flick" || source.type !== "flick") throw new Error("Expected Flick notes");
      const shift = Math.abs(rationalToNumber(note.center) - rationalToNumber(source.center))
        + Math.abs(rationalToNumber(note.width) - rationalToNumber(source.width)) / 2;
      expect(shift).toBeLessThanOrEqual(1 / 128);
    });
  });

  it("preserves native rows whose fixed-point values or tails exceed safe integers", () => {
    const rows = [
      "chart(9007199254.741,4)",
      "track(0,9007199254.741)",
      "hold(9007199254740,1,1,1)",
      "skyarea(9007199254740,2,4,1,3,4,1,0,0,1,1)",
    ];
    const parsed = parseNativeChart(rows.join("\n"));

    expect(parsed.chart.notes).toEqual([]);
    expect(parsed.chart.events).toEqual([]);
    expect(parsed.chart.native?.unknownLines).toEqual(rows);
    expect(parsed.warnings).toHaveLength(5);
  });

  it("rounds internal sub-millisecond times only at native export", () => {
    const chart = createEmptyProject("minimal").charts.minimal!;
    chart.notes.push({ id: "sub-ms", type: "tap", timeUs: 100_500, laneStart: 2, laneSpan: 1 });
    chart.events.push({ id: "lane-sub-ms", type: "lane-visibility", timeUs: 200_500, lane: 2, enabled: false });

    const exported = exportNativeChart(chart);

    expect(exported.text).toContain("tap(101,1,2)");
    expect(exported.text).toContain("lane(201,2,0)");
    expect(exported.warnings).toEqual(expect.arrayContaining([
      expect.stringContaining("Tap time"),
      expect.stringContaining("Lane time"),
    ]));
  });

  it("keeps a tolerance bridge out of native SkyArea output", () => {
    const chart = createEmptyProject("minimal").charts.minimal!;
    const point = { center: rational(1, 2), width: rational(1, 5) };
    chart.notes.push({
      id: "native-tolerance-field",
      type: "field",
      nativeGroupId: 3,
      segments: [
        {
          id: "native-tolerance-first",
          startUs: 0,
          endUs: 100_000,
          start: point,
          end: point,
          leftEasing: "linear",
          rightEasing: "linear",
        },
        {
          id: "native-tolerance-next",
          startUs: 102_000,
          endUs: 202_000,
          start: point,
          end: point,
          leftEasing: "linear",
          rightEasing: "linear",
        },
      ],
    });

    const exported = exportNativeChart(chart);
    expect(exported.text).toContain("skyarea(0,5,10,2,5,10,2,0,0,100,3)");
    expect(exported.text).toContain("skyarea(102,5,10,2,5,10,2,0,0,100,3)");
    const reparsed = parseNativeChart(exported.text).chart;
    const field = reparsed.notes.find((note) => note.type === "field");
    expect(field?.type === "field" && field.segments.map(({ startUs, endUs }) => [startUs, endUs]))
      .toEqual([[0, 100_000], [102_000, 202_000]]);
  });
});

describe("portable native project envelope", () => {
  it("keeps offset in the manifest and writes lane visibility to SPC", () => {
    const project = createEmptyProject("minimal", "9", "Portable");
    const chart = project.charts.minimal!;
    project.manifest.assets.audio = "creator-audio.ogg";
    project.manifest.assets.jacket = "creator-jacket.webp";
    chart.baseTiming.offsetUs = 12_345;
    chart.events.push({ id: "lane", type: "lane-visibility", timeUs: 500_000, lane: 2, enabled: false });

    const portable = serializePortableProject(project);
    expect(portable.warnings).toEqual([expect.stringContaining("offsetUs")]);
    const envelope = JSON.parse(portable.text);
    expect(envelope.charts.minimal).toContain("lane(500,2,0)");
    expect(envelope.manifest.charts[0].editorExtensions).toEqual({
      offsetUs: 12_345,
      laneVisibilitySource: "spc",
      laneVisibility: [{ timeUs: 500_000, lane: 2, enabled: false }],
    });
    expect(envelope.manifest.assets.audio).toBe("creator-audio.ogg");
    expect(envelope.manifest.assets.jacket).toBe("creator-jacket.webp");

    const reopened = parsePortableProject(envelope).bundle;
    expect(reopened.manifest.assets).toEqual({
      audio: "creator-audio.ogg",
      jacket: "creator-jacket.webp",
    });
    expect(reopened.charts.minimal?.baseTiming.offsetUs).toBe(12_345);
    expect(reopened.charts.minimal?.events).toContainEqual({
      id: expect.any(String),
      type: "lane-visibility",
      timeUs: 500_000,
      lane: 2,
      enabled: false,
    });
    expect(reopened.charts.minimal?.events.filter((event) => event.type === "lane-visibility")).toHaveLength(1);
  });

  it("respects external lane edits even in an unmarked manifest with a stale mirror", () => {
    const project = createEmptyProject("minimal");
    project.manifest.charts[0].editorExtensions = {
      offsetUs: 12_345,
      laneVisibility: [
        { timeUs: 500_000, lane: 2, enabled: false },
        { timeUs: 1_000_000, lane: 2, enabled: true },
      ],
    };
    const reopened = parseDesktopProjectSource({
      manifestJson: JSON.stringify(project.manifest),
      charts: [{ difficulty: "minimal", text: "chart(170,4)\nlane(1100,3,0)" }],
    });
    const chart = reopened.bundle.charts.minimal!;
    expect(chart.baseTiming.offsetUs).toBe(12_345);
    expect(chart.events).toEqual([
      { id: expect.any(String), type: "lane-visibility", timeUs: 1_100_000, lane: 3, enabled: false },
    ]);
    expect(serializeNativeProject(reopened.bundle).charts[0].text.match(/lane\(.+\)/g))
      .toEqual(["lane(1100,3,0)"]);
  });

  it("honours deletion of the last native lane in desktop and portable projects", () => {
    const project = createEmptyProject("minimal");
    project.charts.minimal!.events.push({
      id: "lane", type: "lane-visibility", timeUs: 500_000, lane: 2, enabled: false,
    });
    const saved = serializeNativeProject(project);
    const source = saved.charts[0].text.replace("lane(500,2,0)", "");
    const desktop = parseDesktopProjectSource({
      manifestJson: JSON.stringify(saved.manifest),
      charts: [{ ...saved.charts[0], text: source }],
    });
    const envelope = JSON.parse(serializePortableProject(project).text);
    envelope.charts.minimal = source;
    for (const reopened of [desktop, parsePortableProject(envelope)]) {
      expect(reopened.bundle.charts.minimal!.events).toEqual([]);
      expect(reopened.warnings).toEqual([]);
      expect(serializeNativeProject(reopened.bundle).charts[0].text).not.toContain("lane(");
    }
  });

  it("loads legacy manifest lane mirrors when native text has no lane rows", () => {
    const project = createEmptyProject("minimal", "9", "Legacy");
    project.manifest.charts[0].editorExtensions!.laneVisibility = [
      { timeUs: 500_000, lane: 2, enabled: false },
    ];

    const { bundle: reopened, warnings } = parseNativeProject(project.manifest, { minimal: "chart(170,4)" });

    expect(reopened.charts.minimal?.events).toContainEqual({
      id: expect.any(String),
      type: "lane-visibility",
      timeUs: 500_000,
      lane: 2,
      enabled: false,
    });
    expect(warnings).toEqual([expect.stringContaining("laneVisibility")]);
    const saved = serializeNativeProject(reopened);
    expect(saved.charts[0].text).toContain("lane(500,2,0)");
    expect(parseNativeProject(saved.manifest, { minimal: "chart(170,4)" }).bundle.charts.minimal!.events)
      .toEqual([]);
  });

  it("requires portable chart sources to exactly match manifest references", () => {
    const project = createEmptyProject("minimal", "9", "Portable set");
    const envelope = JSON.parse(serializePortableProject(project).text);

    const missing = structuredClone(envelope);
    delete missing.charts.minimal;
    expect(() => parsePortableProject(missing)).toThrow(/at least one|missing chart source/);

    const extra = structuredClone(envelope);
    extra.charts.ultimate = "chart(170,4)";
    expect(() => parsePortableProject(extra)).toThrow(/unreferenced chart source ultimate/);
  });
});

describe("chart validation", () => {
  it("uses the BPM-aware SkyArea connection tolerance without changing source times", () => {
    const project = createEmptyProject("minimal");
    const chart = project.charts.minimal!;
    const point = { center: rational(1, 2), width: rational(1, 4) };
    chart.notes.push({
      id: "tolerant-field",
      type: "field",
      segments: [
        {
          id: "tolerant-first",
          startUs: 0,
          endUs: 100_000,
          start: point,
          end: point,
          leftEasing: "linear",
          rightEasing: "linear",
        },
        {
          id: "tolerant-next",
          startUs: 102_000,
          endUs: 202_000,
          start: point,
          end: point,
          leftEasing: "linear",
          rightEasing: "linear",
        },
      ],
    });

    const gapIssues = () => validateChart(chart).filter((issue) => issue.code === "sky-area.gap");
    expect(gapIssues()).toHaveLength(0);
    chart.notes[0].type === "field" && (chart.notes[0].segments[1].startUs = 102_001);
    expect(gapIssues()).toHaveLength(1);

    chart.baseTiming.bpmMicro = 300_000_000;
    chart.notes[0].type === "field" && (chart.notes[0].segments[1].startUs = 101_000);
    expect(gapIssues()).toHaveLength(0);
    chart.notes[0].type === "field" && (chart.notes[0].segments[1].startUs = 101_001);
    expect(gapIssues()).toHaveLength(1);
    expect(chart.notes[0].type === "field" && chart.notes[0].segments.map(({ startUs, endUs }) => [startUs, endUs]))
      .toEqual([[0, 100_000], [101_001, 202_000]]);
  });

  it("accepts exact SKY boundary contact and rejects a truly out-of-range Rational", () => {
    const chart = createEmptyProject("forbidden").charts.forbidden!;
    chart.notes.push(
      {
        id: "exact-flick",
        type: "flick",
        timeUs: 0,
        center: rational(27, 50),
        width: rational(23, 25),
        direction: "left",
      },
      {
        id: "exact-field",
        type: "field",
        segments: [{
          id: "exact-segment",
          startUs: 0,
          endUs: 1_000_000,
          start: { center: rational(1, 2), width: rational(1) },
          end: { center: rational(1, 10), width: rational(1, 5) },
          leftEasing: "linear",
          rightEasing: "linear",
        }],
      },
      {
        id: "outside-flick",
        type: "flick",
        timeUs: 1_000_000,
        center: rational(540_001, 1_000_000),
        width: rational(919_999, 1_000_000),
        direction: "right",
      },
    );

    const issues = validateChart(chart);
    expect(issues.filter((issue) => issue.objectId === "exact-flick")).toEqual([]);
    expect(issues.filter((issue) => issue.objectId === "exact-field")).toEqual([]);
    expect(issues.filter((issue) => issue.objectId === "outside-flick").map((issue) => issue.code))
      .toContain("flick.bounds");
  });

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
