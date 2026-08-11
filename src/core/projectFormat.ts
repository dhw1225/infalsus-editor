import { createEmptyProject, createId, DIFFICULTIES, titleFromNativeFileName } from "./defaults";
import { parseProjectManifest, portableProjectSchema, projectBundleSchema } from "./schema";
import { exportNativeChart, parseNativeChart } from "./spc";
import type {
  ChartV1,
  Difficulty,
  ProjectBundleV1,
  ProjectManifestV2,
} from "./types";

export const PORTABLE_PROJECT_FORMAT = "infalsus-portable-v2" as const;

export interface PortableProjectV2 {
  schemaVersion: 2;
  format: typeof PORTABLE_PROJECT_FORMAT;
  manifest: ProjectManifestV2;
  charts: Partial<Record<Difficulty, string>>;
}

export interface NativeProjectSerialization {
  manifest: ProjectManifestV2;
  charts: Array<{ difficulty: Difficulty; relativePath: string; text: string }>;
  warnings: string[];
}

export interface NativeProjectParseResult {
  bundle: ProjectBundleV1;
  warnings: string[];
}

export interface DesktopProjectSource {
  manifestJson: string;
  charts: Array<{ difficulty: Difficulty; relativePath: string; text: string }>;
}

export function nativeChartPath(difficulty: Difficulty): string {
  return `${difficulty}.spc`;
}

function extensionForChart(chart: ChartV1) {
  return {
    offsetUs: chart.baseTiming.offsetUs,
    laneVisibility: chart.events
      .filter((event): event is Extract<ChartV1["events"][number], { type: "lane-visibility" }> => event.type === "lane-visibility")
      .map((event) => ({
        timeUs: event.timeUs,
        lane: event.lane,
        enabled: event.enabled,
      })),
  };
}

function nativeLaneKey(timeUs: number, lane: number): string {
  return `${Math.round(timeUs / 1_000)}:${lane}`;
}

/** Create the v2 manifest that accompanies native chart text. */
export function manifestForBundle(bundle: ProjectBundleV1): ProjectManifestV2 {
  const charts = DIFFICULTIES
    .filter((difficulty) => bundle.charts[difficulty] !== undefined)
    .map((difficulty) => {
      const chart = bundle.charts[difficulty]!;
      return {
        difficulty,
        chartFile: nativeChartPath(difficulty),
        level: chart.level,
        editorExtensions: extensionForChart(chart),
      };
    });
  return {
    schemaVersion: 2,
    projectId: bundle.manifest.projectId,
    metadata: { ...bundle.manifest.metadata },
    assets: { ...bundle.manifest.assets },
    charts,
  };
}

function chartWithManifestExtensions(
  chart: ChartV1,
  difficulty: Difficulty,
  level: string,
  reference: ProjectManifestV2["charts"][number],
): ChartV1 {
  chart.difficulty = difficulty;
  chart.level = level;
  chart.baseTiming.offsetUs = reference.editorExtensions?.offsetUs ?? 0;
  const nativeLaneKeys = new Set(
    chart.events
      .filter((event): event is Extract<ChartV1["events"][number], { type: "lane-visibility" }> => event.type === "lane-visibility")
      .map((event) => nativeLaneKey(event.timeUs, event.lane)),
  );
  const laneEvents = (reference.editorExtensions?.laneVisibility ?? []).map((event) => ({
    id: createId(),
    type: "lane-visibility" as const,
    timeUs: event.timeUs,
    lane: event.lane,
    enabled: event.enabled,
  })).filter((event) => !nativeLaneKeys.has(nativeLaneKey(event.timeUs, event.lane)));
  chart.events = [...chart.events, ...laneEvents].sort((left, right) => left.timeUs - right.timeUs);
  return chart;
}

export function parseNativeProject(
  manifestInput: unknown,
  sources: Partial<Record<Difficulty, string>>,
): NativeProjectParseResult {
  const manifest = parseProjectManifest(manifestInput);
  const charts: Partial<Record<Difficulty, ChartV1>> = {};
  const warnings: string[] = [];
  for (const reference of manifest.charts) {
    const source = sources[reference.difficulty];
    if (source === undefined) {
      throw new Error(`Missing native chart source for ${reference.difficulty}`);
    }
    const parsed = parseNativeChart(source, reference.difficulty);
    warnings.push(...parsed.warnings.map((warning) => `${reference.difficulty}: ${warning}`));
    charts[reference.difficulty] = chartWithManifestExtensions(
      parsed.chart,
      reference.difficulty,
      reference.level,
      reference,
    );
  }
  const bundle = projectBundleSchema.parse({ manifest, charts }) as ProjectBundleV1;
  return { bundle, warnings };
}

export function parsePortableProject(input: unknown): NativeProjectParseResult {
  const portable = portableProjectSchema.parse(input) as PortableProjectV2;
  return parseNativeProject(portable.manifest, portable.charts);
}

export function serializeNativeProject(bundle: ProjectBundleV1): NativeProjectSerialization {
  projectBundleSchema.parse(bundle);
  const manifest = manifestForBundle(bundle);
  const warnings: string[] = [];
  const charts = manifest.charts.map((reference) => {
    const chart = bundle.charts[reference.difficulty];
    if (!chart) throw new Error(`Missing chart for ${reference.difficulty}`);
    if (chart.baseTiming.offsetUs !== 0) {
      warnings.push(`${reference.difficulty}: offsetUs is stored in the manifest editor extension and omitted from native chart text`);
    }
    const exported = exportNativeChart(chart);
    warnings.push(...exported.warnings.map((warning) => `${reference.difficulty}: ${warning}`));
    return {
      difficulty: reference.difficulty,
      relativePath: reference.chartFile,
      text: exported.text,
    };
  });
  projectBundleSchema.parse({ manifest, charts: bundle.charts });
  return { manifest, charts, warnings };
}

export function serializePortableProject(bundle: ProjectBundleV1): {
  text: string;
  warnings: string[];
} {
  const serialized = serializeNativeProject(bundle);
  const envelope: PortableProjectV2 = {
    schemaVersion: 2,
    format: PORTABLE_PROJECT_FORMAT,
    manifest: serialized.manifest,
    charts: Object.fromEntries(serialized.charts.map((chart) => [chart.difficulty, chart.text])) as Partial<Record<Difficulty, string>>,
  };
  return {
    text: `${JSON.stringify(envelope, null, 2)}\n`,
    warnings: serialized.warnings,
  };
}

export function parseDesktopProjectSource(input: unknown): NativeProjectParseResult {
  if (!input || typeof input !== "object") throw new Error("Desktop project response is invalid");
  const value = input as { manifestJson?: unknown; charts?: unknown };
  if (typeof value.manifestJson !== "string" || !Array.isArray(value.charts)) {
    throw new Error("Desktop project response is missing manifestJson or charts");
  }
  const sources: Partial<Record<Difficulty, string>> = {};
  for (const item of value.charts) {
    if (!item || typeof item !== "object") throw new Error("Desktop chart response is invalid");
    const chart = item as { difficulty?: unknown; text?: unknown };
    if (!DIFFICULTIES.includes(chart.difficulty as Difficulty) || typeof chart.text !== "string") {
      throw new Error("Desktop chart response has an invalid difficulty or text");
    }
    sources[chart.difficulty as Difficulty] = chart.text;
  }
  return parseNativeProject(JSON.parse(value.manifestJson), sources);
}

export function createProjectFromNativeChart(
  chart: ChartV1,
  difficulty: Difficulty,
  level: string,
  title: string,
): ProjectBundleV1 {
  const bundle = createEmptyProject(difficulty, level, title);
  chart.difficulty = difficulty;
  chart.level = level;
  chart.baseTiming.offsetUs = 0;
  bundle.charts[difficulty] = chart;
  bundle.manifest.metadata.title = title;
  return bundle;
}
