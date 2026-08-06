import { z } from "zod";
import { migrateProjectBundle } from "./migrations";
import type { ProjectBundleV1 } from "./types";

const safeInteger = z.number().int().safe();
const uuidLike = z.string().min(1);
const rationalSchema = z.object({
  numerator: safeInteger,
  denominator: safeInteger.positive(),
});

const fieldPointSchema = z.object({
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
  durationUs: safeInteger,
  laneStart: safeInteger,
  laneSpan: safeInteger,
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

const fieldSegmentSchema = z.object({
  id: uuidLike,
  startUs: safeInteger,
  endUs: safeInteger,
  start: fieldPointSchema,
  end: fieldPointSchema,
  centerEasing: z.enum(["linear", "ease-in", "ease-out"]),
  widthEasing: z.enum(["linear", "ease-in", "ease-out"]),
});

const fieldSchema = z.object({
  id: uuidLike,
  type: z.literal("field"),
  segments: z.array(fieldSegmentSchema),
  nativeGroupId: safeInteger.optional(),
});

const noteSchema = z.discriminatedUnion("type", [
  tapSchema,
  holdSchema,
  flickSchema,
  fieldSchema,
]);

const tempoSchema = z.object({
  id: uuidLike,
  type: z.literal("tempo"),
  timeUs: safeInteger,
  bpmMicro: safeInteger.positive(),
  meterNumerator: safeInteger.positive(),
  meterDenominator: safeInteger.positive(),
  phaseMode: z.enum(["reset", "continue"]),
});

const scrollSchema = z.object({
  id: uuidLike,
  type: z.literal("scroll-speed"),
  timeUs: safeInteger,
  multiplierMicro: safeInteger.positive({ error: "流速倍率必须大于 0" }),
});

const laneSchema = z.object({
  id: uuidLike,
  type: z.literal("lane-visibility"),
  timeUs: safeInteger,
  lane: safeInteger,
  enabled: z.boolean(),
});

const chartSchema = z.object({
  schemaVersion: z.literal(1),
  chartId: uuidLike,
  difficulty: z.enum(["minimal", "evolved", "ultimate", "forbidden"]),
  level: z.string(),
  baseTiming: z.object({
    bpmMicro: safeInteger.positive(),
    meterNumerator: safeInteger.positive(),
    meterDenominator: safeInteger.positive(),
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
  schemaVersion: z.literal(1),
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
    audio: z.string().optional(),
    jacket: z.string().optional(),
  }),
  charts: z.array(z.object({
    difficulty: z.enum(["minimal", "evolved", "ultimate", "forbidden"]),
    chartFile: z.string().min(1),
  })).min(1).max(4),
});

const projectChartsSchema = z.object({
  minimal: chartSchema,
  evolved: chartSchema,
  ultimate: chartSchema,
  forbidden: chartSchema,
}).partial().strict();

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
        message: `难度 ${reference.difficulty} 被重复引用`,
      });
    }
    if (paths.has(reference.chartFile)) {
      context.addIssue({
        code: "custom",
        path: ["manifest", "charts", index, "chartFile"],
        message: `谱面文件 ${reference.chartFile} 被重复引用`,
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
        message: `谱面 ${difficulty} 未在 manifest 中引用`,
      });
    }
    if (chart && chart.difficulty !== difficulty) {
      context.addIssue({
        code: "custom",
        path: ["charts", difficulty, "difficulty"],
        message: `谱面 difficulty 必须与键 ${difficulty} 一致`,
      });
    }
  }
  for (const difficulty of referenced) {
    if (!present.includes(difficulty)) {
      context.addIssue({
        code: "custom",
        path: ["charts", difficulty],
        message: `manifest 引用了缺失的谱面 ${difficulty}`,
      });
    }
  }
});

export function parseProjectBundle(input: unknown): ProjectBundleV1 {
  return projectBundleSchema.parse(migrateProjectBundle(input)) as ProjectBundleV1;
}

export function stringifyProjectBundle(bundle: ProjectBundleV1): string {
  return `${JSON.stringify(projectBundleSchema.parse(bundle), null, 2)}\n`;
}
