import { z } from "zod";
import { migrateProjectBundle } from "./migrations";
import type { ProjectBundleV1, ProjectManifestV2 } from "./types";

// Tauri's production CSP intentionally forbids eval; keep Zod on its interpreter path.
z.config({ jitless: true });

const safeInteger = z.number().int().safe();
const uuidLike = z.string().min(1);
const WINDOWS_RESERVED_NAMES = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;

export function isValidProjectSiblingFileName(value: string): boolean {
  return value.length > 0
    && value.trim().length > 0
    && !/[\\/]/.test(value)
    && !/[\u0000-\u001f<>:"|?*]/.test(value)
    && !/[ .]$/.test(value)
    && value !== "."
    && value !== ".."
    && !WINDOWS_RESERVED_NAMES.test(value);
}

const siblingFileName = z.string().min(1).refine(
  isValidProjectSiblingFileName,
  { message: "File paths must be valid Windows direct children of the project directory" },
);
const siblingChartFileName = siblingFileName.regex(/\.spc$/i, "Chart files must use the .spc extension");
const rationalSchema = z.object({
  numerator: safeInteger,
  denominator: safeInteger.positive(),
});
const positiveRationalSchema = rationalSchema.extend({
  numerator: safeInteger.positive(),
});

const skyAreaPointSchema = z.object({
  center: rationalSchema,
  width: rationalSchema,
});

const tapSchema = z.object({
  id: uuidLike,
  type: z.literal("tap"),
  timeUs: safeInteger,
  laneStart: safeInteger,
  laneSpan: safeInteger,
});

const holdSchema = z.object({
  id: uuidLike,
  type: z.literal("hold"),
  timeUs: safeInteger,
  durationUs: safeInteger.positive(),
  laneStart: safeInteger,
  laneSpan: safeInteger,
}).superRefine((hold, context) => {
  if (!Number.isSafeInteger(hold.timeUs + hold.durationUs)) {
    context.addIssue({
      code: "custom",
      path: ["durationUs"],
      message: "Hold end time must remain within safe integer precision",
    });
  }
});

const flickSchema = z.object({
  id: uuidLike,
  type: z.literal("flick"),
  timeUs: safeInteger,
  center: rationalSchema,
  width: rationalSchema,
  direction: z.enum(["left", "right"]),
  nativeCode: safeInteger.optional(),
});

const skyAreaSegmentSchema = z.object({
  id: uuidLike,
  startUs: safeInteger,
  endUs: safeInteger,
  start: skyAreaPointSchema,
  end: skyAreaPointSchema,
  leftEasing: z.enum(["linear", "ease-in", "ease-out"]),
  rightEasing: z.enum(["linear", "ease-in", "ease-out"]),
});

const skyAreaSchema = z.object({
  id: uuidLike,
  type: z.literal("field"),
  segments: z.array(skyAreaSegmentSchema),
  nativeGroupId: safeInteger.optional(),
});

const noteSchema = z.discriminatedUnion("type", [
  tapSchema,
  holdSchema,
  flickSchema,
  skyAreaSchema,
]);

const tempoSchema = z.object({
  id: uuidLike,
  type: z.literal("tempo"),
  timeUs: safeInteger,
  bpmMicro: safeInteger.positive(),
  beats: positiveRationalSchema,
});

const scrollSchema = z.object({
  id: uuidLike,
  type: z.literal("scroll-speed"),
  timeUs: safeInteger,
  multiplierMicro: safeInteger.positive(),
});

const laneSchema = z.object({
  id: uuidLike,
  type: z.literal("lane-visibility"),
  timeUs: safeInteger,
  lane: safeInteger,
  enabled: z.boolean(),
});

const chartSchema = z.object({
  schemaVersion: z.literal(2),
  chartId: uuidLike,
  difficulty: z.enum(["minimal", "evolved", "ultimate", "forbidden"]),
  level: z.string(),
  baseTiming: z.object({
    bpmMicro: safeInteger.positive(),
    beats: positiveRationalSchema,
    offsetUs: safeInteger,
  }),
  events: z.array(z.discriminatedUnion("type", [tempoSchema, scrollSchema, laneSchema])),
  notes: z.array(noteSchema),
  native: z.object({
    sourceVersion: z.string().optional(),
    unknownLines: z.array(z.string()),
  }).optional(),
});

export const projectManifestSchema = z.object({
  schemaVersion: z.literal(2),
  projectId: uuidLike,
  metadata: z.object({
    title: z.string(),
    artist: z.string(),
    charter: z.string(),
    illustrator: z.string(),
    createdAt: z.string(),
    updatedAt: z.string(),
  }),
  assets: z.object({
    audio: siblingFileName.optional(),
    jacket: siblingFileName.optional(),
  }),
  charts: z.array(z.object({
    difficulty: z.enum(["minimal", "evolved", "ultimate", "forbidden"]),
    chartFile: siblingChartFileName,
    level: z.string(),
    editorExtensions: z.object({
      offsetUs: safeInteger,
      laneVisibilitySource: z.literal("spc").optional(),
      laneVisibility: z.array(z.object({
        timeUs: safeInteger,
        lane: safeInteger,
        enabled: z.boolean(),
      })),
    }).optional(),
  })).min(1).max(4),
}).superRefine((manifest, context) => {
  const destinations = new Map<string, string>([["project.ifproj.json", "project.ifproj.json"]]);
  const register = (value: string, path: Array<string | number>) => {
    const key = value.toLocaleLowerCase("en-US");
    const previous = destinations.get(key);
    if (previous) {
      context.addIssue({
        code: "custom",
        path,
        message: `Project files collide on Windows: ${previous} and ${value}`,
      });
      return;
    }
    destinations.set(key, value);
  };
  manifest.charts.forEach((reference, index) => {
    register(reference.chartFile, ["charts", index, "chartFile"]);
  });
  if (manifest.assets.audio) register(manifest.assets.audio, ["assets", "audio"]);
  if (manifest.assets.jacket) register(manifest.assets.jacket, ["assets", "jacket"]);
});

const projectChartsSchema = z.object({
  minimal: chartSchema.optional(),
  evolved: chartSchema.optional(),
  ultimate: chartSchema.optional(),
  forbidden: chartSchema.optional(),
}).strict();

export const projectBundleSchema = z.object({
  manifest: projectManifestSchema,
  charts: projectChartsSchema,
}).superRefine((bundle, context) => {
  const referenced = new Set<string>();
  const paths = new Set<string>();
  bundle.manifest.charts.forEach((reference, index) => {
    if (referenced.has(reference.difficulty)) {
      context.addIssue({
        code: "custom",
        path: ["manifest", "charts", index, "difficulty"],
        message: `Duplicate chart reference for ${reference.difficulty}`,
      });
    }
    if (paths.has(reference.chartFile)) {
      context.addIssue({
        code: "custom",
        path: ["manifest", "charts", index, "chartFile"],
        message: `Duplicate chart path ${reference.chartFile}`,
      });
    }
    referenced.add(reference.difficulty);
    paths.add(reference.chartFile);
  });

  const present = Object.keys(bundle.charts);
  for (const difficulty of present) {
    const chart = bundle.charts[difficulty as keyof typeof bundle.charts];
    if (!referenced.has(difficulty)) {
      context.addIssue({
        code: "custom",
        path: ["charts", difficulty],
        message: `Manifest references no chart for ${difficulty}`,
      });
    }
    if (chart && chart.difficulty !== difficulty) {
      context.addIssue({
        code: "custom",
        path: ["charts", difficulty, "difficulty"],
        message: `Chart difficulty must match its map key ${difficulty}`,
      });
    }
    const reference = bundle.manifest.charts.find((item) => item.difficulty === difficulty);
    if (chart && reference && chart.level !== reference.level) {
      context.addIssue({
        code: "custom",
        path: ["charts", difficulty, "level"],
        message: `Chart level must match the manifest for ${difficulty}`,
      });
    }
  }
  for (const difficulty of referenced) {
    if (!present.includes(difficulty)) {
      context.addIssue({
        code: "custom",
        path: ["charts", difficulty],
        message: `Manifest references a missing chart ${difficulty}`,
      });
    }
  }
});

const portableChartsSchema = z.object({
  minimal: z.string().optional(),
  evolved: z.string().optional(),
  ultimate: z.string().optional(),
  forbidden: z.string().optional(),
}).strict();

/** Browser-transfer format: a v2 manifest plus native chart source text. */
export const portableProjectSchema = z.object({
  schemaVersion: z.literal(2),
  format: z.literal("infalsus-portable-v2"),
  manifest: projectManifestSchema,
  charts: portableChartsSchema,
}).superRefine((project, context) => {
  if (Object.values(project.charts).every((source) => source === undefined)) {
    context.addIssue({
      code: "custom",
      path: ["charts"],
      message: "Portable project must contain at least one native chart source",
    });
  }
  const referenced = new Set(project.manifest.charts.map((reference) => reference.difficulty));
  const present = new Set(
    Object.entries(project.charts)
      .filter(([, source]) => source !== undefined)
      .map(([difficulty]) => difficulty),
  );
  for (const difficulty of referenced) {
    if (!present.has(difficulty)) {
      context.addIssue({
        code: "custom",
        path: ["charts", difficulty],
        message: `Portable project is missing chart source ${difficulty}`,
      });
    }
  }
  for (const difficulty of present) {
    if (!referenced.has(difficulty as typeof project.manifest.charts[number]["difficulty"])) {
      context.addIssue({
        code: "custom",
        path: ["charts", difficulty],
        message: `Portable project contains unreferenced chart source ${difficulty}`,
      });
    }
  }
});

export function parseProjectBundle(input: unknown): ProjectBundleV1 {
  return projectBundleSchema.parse(migrateProjectBundle(input)) as ProjectBundleV1;
}

export function parseProjectManifest(input: unknown): ProjectManifestV2 {
  return projectManifestSchema.parse(input) as ProjectManifestV2;
}

export function stringifyProjectBundle(bundle: ProjectBundleV1): string {
  return `${JSON.stringify(projectBundleSchema.parse(bundle), null, 2)}\n`;
}
