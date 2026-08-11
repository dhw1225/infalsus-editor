import { rational, rationalFromFloat } from "./rational";
import { bpmNumberToMicro } from "./timing";
import type {
  ChartV1,
  Difficulty,
  ProjectBundleV1,
  ProjectManifestV1,
  SkyAreaNote,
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

let idSequence = 0;

function randomIdPart(): string {
  return Math.floor(Math.random() * 0x1_0000_0000).toString(36).padStart(7, "0");
}

export function createId(): string {
  const sequence = idSequence;
  idSequence = idSequence >= Number.MAX_SAFE_INTEGER ? 0 : idSequence + 1;
  return `id-${Date.now().toString(36)}-${sequence.toString(36)}-${randomIdPart()}${randomIdPart()}`;
}

export function createSkyAreaNote(
  id: string,
  startUs: number,
  durationUs: number,
  center: number,
  width = 0.25,
): SkyAreaNote {
  const point = {
    center: rationalFromFloat(center),
    width: rationalFromFloat(width),
  };
  return {
    id,
    type: "field",
    segments: [{
      id: createId(),
      startUs,
      endUs: startUs + durationUs,
      start: point,
      end: { center: { ...point.center }, width: { ...point.width } },
      leftEasing: "linear",
      rightEasing: "linear",
    }],
  };
}

export function titleFromNativeFileName(fileName: string): string {
  const baseName = fileName.split(/[\\/]/).at(-1) ?? fileName;
  return baseName.replace(/\.(?:spc|txt)$/i, "") || "Untitled chart";
}

export function createEmptyChart(difficulty: Difficulty, bpm = 170, level = ""): ChartV1 {
  return {
    schemaVersion: 2,
    chartId: createId(),
    difficulty,
    level,
    baseTiming: {
      bpmMicro: bpmNumberToMicro(bpm),
      beats: rational(4),
      offsetUs: 0,
    },
    events: [],
    notes: [],
  };
}

export function createEmptyProject(
  difficulty: Difficulty = "minimal",
  level = "",
  title = "未命名工程",
): ProjectBundleV1 {
  const now = new Date().toISOString();
  const manifest: ProjectManifestV1 = {
    schemaVersion: 2,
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
    charts: [{
      difficulty,
      chartFile: `${difficulty}.spc`,
      level,
      editorExtensions: { offsetUs: 0, laneVisibility: [] },
    }],
  };
  return {
    manifest,
    charts: { [difficulty]: createEmptyChart(difficulty, 170, level) },
  };
}

export function createDemoProject(): ProjectBundleV1 {
  const bundle = createEmptyProject("forbidden", "10", "Prototype Signal");
  const chart = bundle.charts.forbidden!;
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
        leftEasing: "ease-in",
        rightEasing: "ease-out",
      }],
    },
  ];
  return bundle;
}
