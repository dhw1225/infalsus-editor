import { rational } from "./rational";
import type {
  ChartV1,
  Difficulty,
  ProjectBundleV1,
  ProjectManifestV1,
} from "./types";

export const DIFFICULTIES: Difficulty[] = [
  "minimal",
  "evolved",
  "ultimate",
  "forbidden",
];

export const DIFFICULTY_LABELS: Record<Difficulty, string> = {
  minimal: "MINIMAL",
  evolved: "EVOLVED",
  ultimate: "ULTIMATE",
  forbidden: "FORBIDDEN",
};

export function createId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export function createEmptyChart(difficulty: Difficulty, bpm = 170): ChartV1 {
  return {
    schemaVersion: 1,
    chartId: createId(),
    difficulty,
    level: "?",
    baseTiming: {
      bpmMicro: Math.round(bpm * 1_000_000),
      meterNumerator: 4,
      meterDenominator: 4,
      offsetUs: 0,
    },
    events: [],
    notes: [],
  };
}

export function createEmptyProject(title = "未命名工程"): ProjectBundleV1 {
  const now = new Date().toISOString();
  const manifest: ProjectManifestV1 = {
    schemaVersion: 1,
    projectId: createId(),
    metadata: {
      title,
      artist: "",
      charter: "",
      illustrator: "",
      createdAt: now,
      updatedAt: now,
    },
    assets: {},
    charts: DIFFICULTIES.map((difficulty) => ({
      difficulty,
      chartFile: `charts/${difficulty}.ifchart.json`,
    })),
  };
  return {
    manifest,
    charts: {
      minimal: createEmptyChart("minimal"),
      evolved: createEmptyChart("evolved"),
      ultimate: createEmptyChart("ultimate"),
      forbidden: createEmptyChart("forbidden"),
    },
  };
}

export function createDemoProject(): ProjectBundleV1 {
  const bundle = createEmptyProject("Prototype Signal");
  const chart = bundle.charts.forbidden;
  chart.level = "10";
  chart.notes = [
    { id: createId(), type: "tap", timeUs: 1_000_000, laneStart: 1, laneSpan: 1 },
    { id: createId(), type: "tap", timeUs: 1_500_000, laneStart: 3, laneSpan: 2 },
    { id: createId(), type: "hold", timeUs: 2_000_000, durationUs: 1_500_000, laneStart: 2, laneSpan: 1 },
    {
      id: createId(),
      type: "flick",
      timeUs: 2_750_000,
      center: rational(1, 3),
      width: rational(1, 5),
      direction: "left",
    },
    {
      id: createId(),
      type: "field",
      segments: [{
        id: createId(),
        startUs: 3_500_000,
        endUs: 5_500_000,
        start: { center: rational(1, 3), width: rational(1, 4) },
        end: { center: rational(2, 3), width: rational(2, 5) },
        centerEasing: "ease-in",
        widthEasing: "ease-out",
      }],
    },
  ];
  return bundle;
}

