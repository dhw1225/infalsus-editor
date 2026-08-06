import { createEmptyChart, createId } from "./defaults";
import { rational } from "./rational";
import { bpmMicroToNumber, bpmNumberToMicro } from "./timing";
import type {
  ChartV1,
  Difficulty,
  Easing,
  FieldSegment,
  FlickDirection,
  Rational,
  SkyAreaGroup,
} from "./types";

export interface SpcParseResult {
  chart: ChartV1;
  warnings: string[];
}

export interface SpcExportResult {
  text: string;
  warnings: string[];
}

const EASING_FROM_NATIVE: Record<number, Easing> = {
  0: "linear",
  1: "ease-out",
  2: "ease-in",
};

const EASING_TO_NATIVE: Record<Easing, number> = {
  linear: 0,
  "ease-out": 1,
  "ease-in": 2,
};

function parseArgs(source: string): number[] {
  return source.split(",").map((part) => {
    const value = Number(part.trim());
    if (!Number.isFinite(value)) throw new Error(`Invalid numeric argument: ${part}`);
    return value;
  });
}

function directionFromCode(code: number): FlickDirection {
  return code === 16 ? "left" : "right";
}

function timeMsToUs(value: number): number {
  return Math.round(value * 1_000);
}

function timeUsToMs(value: number): number {
  return Math.round(value / 1_000);
}

function findOrCreateFieldGroup(
  groups: Map<number, SkyAreaGroup>,
  implicit: SkyAreaGroup[],
  explicitId: number | undefined,
  segment: FieldSegment,
): SkyAreaGroup {
  if (explicitId !== undefined) {
    let group = groups.get(explicitId);
    if (!group) {
      group = { id: createId(), type: "field", segments: [], nativeGroupId: explicitId };
      groups.set(explicitId, group);
    }
    group.segments.push(segment);
    return group;
  }
  const previous = implicit.at(-1);
  if (previous && Math.abs((previous.segments.at(-1)?.endUs ?? 0) - segment.startUs) <= 2_000) {
    previous.segments.push(segment);
    return previous;
  }
  const group: SkyAreaGroup = { id: createId(), type: "field", segments: [segment] };
  implicit.push(group);
  return group;
}

export function parseSpc(text: string, difficulty: Difficulty = "forbidden"): SpcParseResult {
  const chart = createEmptyChart(difficulty);
  chart.native = { sourceVersion: "experimental-v1", unknownLines: [] };
  const warnings: string[] = [];
  const explicitGroups = new Map<number, SkyAreaGroup>();
  const implicitGroups: SkyAreaGroup[] = [];

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim().replace(/;$/, "");
    if (!line || line.startsWith("//") || line.startsWith("#")) continue;
    const match = /^([a-z]+)\s*\((.*)\)$/.exec(line);
    if (!match) {
      chart.native.unknownLines.push(rawLine);
      warnings.push(`无法识别的 SPC 行：${rawLine}`);
      continue;
    }
    const [, name, rawArgs] = match;
    try {
      const args = parseArgs(rawArgs);
      switch (name) {
        case "chart": {
          chart.baseTiming.bpmMicro = bpmNumberToMicro(args[0] ?? 170);
          chart.baseTiming.meterNumerator = Math.round(args[1] ?? 4);
          break;
        }
        case "tap":
          chart.notes.push({
            id: createId(), type: "tap", timeUs: timeMsToUs(args[0]),
            laneStart: Math.round(args[1]), laneSpan: Math.round(args[2]),
          });
          break;
        case "hold":
          chart.notes.push({
            id: createId(), type: "hold", timeUs: timeMsToUs(args[0]),
            laneStart: Math.round(args[1]), laneSpan: Math.round(args[2]),
            durationUs: timeMsToUs(args[3]),
          });
          break;
        case "flick": {
          const code = Math.round(args[4]);
          if (![4, 16].includes(code)) warnings.push(`Flick 原生值 ${code} 的方向含义未确认，已保留原值。`);
          chart.notes.push({
            id: createId(), type: "flick", timeUs: timeMsToUs(args[0]),
            center: rational(Math.round(args[1]), Math.round(args[2])),
            width: rational(Math.round(args[3]), Math.round(args[2])),
            direction: directionFromCode(code), nativeCode: code,
          });
          break;
        }
        case "skyarea": {
          if (args.length < 10) throw new Error("skyarea requires at least 10 arguments");
          const segment: FieldSegment = {
            id: createId(),
            startUs: timeMsToUs(args[0]),
            endUs: timeMsToUs(args[0] + args[9]),
            start: {
              center: rational(Math.round(args[1]), Math.round(args[2])),
              width: rational(Math.round(args[3]), Math.round(args[2])),
            },
            end: {
              center: rational(Math.round(args[4]), Math.round(args[5])),
              width: rational(Math.round(args[6]), Math.round(args[5])),
            },
            centerEasing: EASING_FROM_NATIVE[Math.round(args[7])] ?? "linear",
            widthEasing: EASING_FROM_NATIVE[Math.round(args[8])] ?? "linear",
          };
          findOrCreateFieldGroup(
            explicitGroups,
            implicitGroups,
            args.length >= 11 ? Math.round(args[10]) : undefined,
            segment,
          );
          break;
        }
        case "bpm":
          chart.events.push({
            id: createId(), type: "tempo", timeUs: timeMsToUs(args[0]),
            bpmMicro: bpmNumberToMicro(args[1]),
            meterNumerator: Math.round(args[2] ?? 4), meterDenominator: 4,
            phaseMode: (args[3] ?? 0) === 0 ? "reset" : "continue",
          });
          break;
        case "track":
          if (!Number.isFinite(args[1]) || args[1] <= 0) {
            throw new RangeError(`流速倍率必须大于 0（${args[0]} ms：${args[1]}）`);
          }
          chart.events.push({
            id: createId(), type: "scroll-speed", timeUs: timeMsToUs(args[0]),
            multiplierMicro: Math.round(args[1] * 1_000_000),
          });
          break;
        case "lane":
          chart.events.push({
            id: createId(), type: "lane-visibility", timeUs: timeMsToUs(args[0]),
            lane: Math.round(args[1]), enabled: Math.round(args[2]) === 1,
          });
          break;
        default:
          chart.native.unknownLines.push(rawLine);
          warnings.push(`${name} 尚不受支持，已作为原生扩展保留。`);
      }
    } catch (error) {
      if (name === "track" && error instanceof RangeError) throw error;
      chart.native.unknownLines.push(rawLine);
      warnings.push(`解析失败：${rawLine}（${error instanceof Error ? error.message : String(error)}）`);
    }
  }
  chart.notes.push(...implicitGroups, ...explicitGroups.values());
  chart.notes.sort((a, b) => {
    const aTime = a.type === "field" && a.segments.length > 0 ? Math.min(...a.segments.map((segment) => segment.startUs)) : (a.type === "field" ? 0 : a.timeUs);
    const bTime = b.type === "field" && b.segments.length > 0 ? Math.min(...b.segments.map((segment) => segment.startUs)) : (b.type === "field" ? 0 : b.timeUs);
    return aTime - bTime;
  });
  chart.events.sort((a, b) => a.timeUs - b.timeUs);
  return { chart, warnings };
}

function gcd(a: number, b: number): number {
  while (b !== 0) [a, b] = [b, a % b];
  return Math.abs(a) || 1;
}

function lcm(a: number, b: number): number {
  return Math.abs((a / gcd(a, b)) * b);
}

function commonNativePair(center: Rational, width: Rational): [number, number, number] {
  const denominator = lcm(center.denominator, width.denominator);
  return [
    center.numerator * (denominator / center.denominator),
    denominator,
    width.numerator * (denominator / width.denominator),
  ];
}

function decimal(value: number, digits = 6): string {
  return value.toFixed(digits).replace(/(?:\.0+|(\.\d*?[1-9])0+)$/, "$1");
}

export function exportSpc(chart: ChartV1): SpcExportResult {
  const warnings: string[] = [];
  const entries: Array<{ timeUs: number; line: string }> = [];
  for (const note of chart.notes) {
    if (note.type === "tap") {
      entries.push({ timeUs: note.timeUs, line: `tap(${timeUsToMs(note.timeUs)},${note.laneStart},${note.laneSpan})` });
    } else if (note.type === "hold") {
      entries.push({ timeUs: note.timeUs, line: `hold(${timeUsToMs(note.timeUs)},${note.laneStart},${note.laneSpan},${timeUsToMs(note.durationUs)})` });
    } else if (note.type === "flick") {
      const [center, denominator, width] = commonNativePair(note.center, note.width);
      const code = note.nativeCode ?? (note.direction === "left" ? 16 : 4);
      entries.push({ timeUs: note.timeUs, line: `flick(${timeUsToMs(note.timeUs)},${center},${denominator},${width},${code})` });
    } else {
      note.segments.forEach((segment) => {
        const start = commonNativePair(segment.start.center, segment.start.width);
        const end = commonNativePair(segment.end.center, segment.end.width);
        const groupSuffix = note.nativeGroupId === undefined ? "" : `,${note.nativeGroupId}`;
        entries.push({
          timeUs: segment.startUs,
          line: `skyarea(${timeUsToMs(segment.startUs)},${start[0]},${start[1]},${start[2]},${end[0]},${end[1]},${end[2]},${EASING_TO_NATIVE[segment.centerEasing]},${EASING_TO_NATIVE[segment.widthEasing]},${timeUsToMs(segment.endUs - segment.startUs)}${groupSuffix})`,
        });
      });
    }
  }
  for (const event of chart.events) {
    if (event.type === "tempo") {
      entries.push({
        timeUs: event.timeUs,
        line: `bpm(${timeUsToMs(event.timeUs)},${decimal(bpmMicroToNumber(event.bpmMicro))},${decimal(event.meterNumerator)},${event.phaseMode === "reset" ? 0 : 1})`,
      });
    } else if (event.type === "scroll-speed") {
      entries.push({ timeUs: event.timeUs, line: `track(${timeUsToMs(event.timeUs)},${decimal(event.multiplierMicro / 1_000_000)})` });
    } else {
      entries.push({ timeUs: event.timeUs, line: `lane(${timeUsToMs(event.timeUs)},${event.lane},${event.enabled ? 1 : 0})` });
    }
  }
  entries.sort((a, b) => a.timeUs - b.timeUs);
  const lines = [
    `chart(${decimal(bpmMicroToNumber(chart.baseTiming.bpmMicro))},${decimal(chart.baseTiming.meterNumerator)})`,
    ...entries.map((entry) => entry.line),
  ];
  if (chart.native?.unknownLines.length) {
    warnings.push(`${chart.native.unknownLines.length} 行未知原生数据被附加到文件末尾，游戏兼容性未知。`);
    lines.push(...chart.native.unknownLines);
  }
  return { text: `${lines.join("\n")}\n`, warnings };
}
