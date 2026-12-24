import { createEmptyChart, createId } from "./defaults";
import { COMPACT_RATIONAL_MAX_DENOMINATOR, rational, rationalEquals } from "./rational";
import { bpmNumberToMicro } from "./timing";
import type {
  ChartV1,
  Difficulty,
  Easing,
  SkyAreaSegment,
  FlickDirection,
  Rational,
  SkyAreaNote,
} from "./types";
import { NATIVE_CHART_FORMAT_VERSION } from "./types";

export interface NativeChartParseResult {
  chart: ChartV1;
  warnings: string[];
}

export interface NativeChartExportResult {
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

interface NativeArgument {
  raw: string;
  value: number;
}

function parseNumber(raw: string): number {
  const token = raw.trim();
  // Number("") is zero. An omitted lane or timestamp must stay an unknown
  // row, not silently become a valid side key or a note at time zero.
  if (!token) throw new Error("empty numeric argument");
  const value = Number(token);
  if (!Number.isFinite(value)) throw new Error(`invalid numeric argument: ${raw}`);
  return value;
}

function parseArgs(source: string): NativeArgument[] {
  if (!source.trim()) return [];
  return source.split(",").map((part) => ({
    raw: part.trim(),
    value: parseNumber(part),
  }));
}

/** Parse a decimal token without converting it through a binary float. */
function parseNativeRational(raw: string): Rational {
  const token = raw.trim();
  const match = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))$/.exec(token);
  if (!match) throw new Error(`invalid rational argument: ${raw}`);
  const sign = match[1] === "-" ? -1 : 1;
  const integerPart = match[2] ?? "0";
  const fractionalPart = match[3] ?? match[4] ?? "";
  const digits = `${integerPart}${fractionalPart}`;
  const numerator = Number(digits || "0") * sign;
  const denominator = 10 ** fractionalPart.length;
  if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator)) {
    throw new Error(`rational argument is outside safe integer precision: ${raw}`);
  }
  return rational(numerator, denominator);
}

function requireArity(name: string, args: NativeArgument[], expected: number | [number, number]): void {
  const valid = Array.isArray(expected)
    ? args.length >= expected[0] && args.length <= expected[1]
    : args.length === expected;
  if (!valid) {
    const description = Array.isArray(expected)
      ? `${expected[0]}-${expected[1]}`
      : String(expected);
    throw new Error(`${name} expects ${description} arguments, received ${args.length}`);
  }
}

function arg(args: NativeArgument[], index: number, name: string): NativeArgument {
  const value = args[index];
  if (!value) throw new Error(`${name} is missing argument ${index + 1}`);
  return value;
}

function positiveInteger(value: number, label: string): number {
  const integer = Math.round(value);
  if (!Number.isSafeInteger(value) || integer <= 0) throw new Error(`${label} must be a positive safe integer`);
  return integer;
}

function nonNegativeInteger(value: number, label: string): number {
  const integer = Math.round(value);
  if (!Number.isSafeInteger(value) || integer < 0) throw new Error(`${label} must be a non-negative safe integer`);
  return integer;
}

function laneIndex(value: number, label: string): number {
  const lane = nonNegativeInteger(value, label);
  if (lane > 5) throw new Error(`${label} must be between 0 and 5`);
  return lane;
}

function binaryFlag(value: number, label: string): boolean {
  const flag = nonNegativeInteger(value, label);
  if (flag > 1) throw new Error(`${label} must be 0 or 1`);
  return flag === 1;
}

function easingFromNative(value: number): Easing {
  const easing = EASING_FROM_NATIVE[Math.round(value)];
  if (!easing || !Number.isInteger(value)) throw new Error(`unsupported skyarea shape ${value}`);
  return easing;
}

function directionFromCode(code: number): FlickDirection {
  return code === 16 ? "left" : "right";
}

/**
 * Select the native direction code from the edited semantic direction.
 *
 * Native imports retain undocumented codes so an untouched chart can round-trip
 * without silently losing source data. Once the editor's semantic direction no
 * longer agrees with that code, the canonical documented code must win.
 */
export function nativeFlickDirectionCode(direction: FlickDirection, nativeCode?: number): number {
  return nativeCode !== undefined && directionFromCode(nativeCode) === direction
    ? nativeCode
    : direction === "left" ? 16 : 4;
}

function timeMsToUs(value: number, label: string): number {
  if (!Number.isInteger(value)) {
    throw new Error(`${label} must be an integer number of milliseconds`);
  }
  if (!Number.isSafeInteger(value) || !Number.isSafeInteger(value * 1_000)) {
    throw new Error(`${label} is outside safe integer microsecond precision: ${value}`);
  }
  return value * 1_000;
}

function timeUsToMs(
  value: number,
  label: string,
  warnings: string[],
  minimumMs?: number,
): string {
  if (!Number.isSafeInteger(value)) {
    throw new Error(`${label} is outside safe integer microsecond precision: ${value}`);
  }
  const roundedMs = Math.round(value / 1_000);
  const outputMs = minimumMs === undefined ? roundedMs : Math.max(minimumMs, roundedMs);
  if (outputMs * 1_000 !== value) {
    warnings.push(`${label} ${value}µs is not exactly representable as an integer native millisecond; rounded to ${outputMs} ms`);
  }
  return String(outputMs);
}

function microToNativeDecimal(value: number): string {
  const sign = value < 0 ? "-" : "";
  const absolute = Math.abs(Math.round(value));
  const whole = Math.floor(absolute / 1_000_000);
  const fraction = absolute % 1_000_000;
  if (fraction === 0) return `${sign}${whole}`;
  return `${sign}${whole}.${String(fraction).padStart(6, "0").replace(/0+$/, "")}`;
}

function microToMinimumFractionDigits(value: number, minimumDigits: number): string {
  const decimal = microToNativeDecimal(value);
  const dotIndex = decimal.indexOf(".");
  if (dotIndex < 0) return `${decimal}.${"0".repeat(minimumDigits)}`;
  const fractionalDigits = decimal.length - dotIndex - 1;
  return fractionalDigits >= minimumDigits
    ? decimal
    : decimal.padEnd(decimal.length + minimumDigits - fractionalDigits, "0");
}

function bpmMicroToNativeDecimal(value: number): string {
  return microToMinimumFractionDigits(value, 2);
}

/** The native track multiplier is a float token, so whole values keep one decimal place. */
function trackMultiplierMicroToNativeDecimal(value: number): string {
  return microToMinimumFractionDigits(value, 1);
}

function nativeBeatsDecimal(value: Rational): { text: string; exact: boolean } {
  const numerator = BigInt(value.numerator);
  const denominator = BigInt(value.denominator);
  const sign = numerator < 0n ? "-" : "";
  const absoluteNumerator = numerator < 0n ? -numerator : numerator;
  const scaledNumerator = absoluteNumerator * 100n;
  let roundedHundredths = scaledNumerator / denominator;
  const remainder = scaledNumerator % denominator;

  if (remainder * 2n >= denominator) {
    roundedHundredths += 1n;
  }

  const wholePart = roundedHundredths / 100n;
  const fractionalPart = String(roundedHundredths % 100n).padStart(2, "0");
  const text = `${sign}${wholePart}.${fractionalPart}`;

  try {
    const parsed = parseNativeRational(text);
    return {
      text,
      exact: rationalEquals(parsed, value),
    };
  } catch {
    return { text, exact: false };
  }
}

function skyAreaPointFromNative(position: NativeArgument, positionDenominator: NativeArgument, width: NativeArgument): {
  center: Rational;
  width: Rational;
} {
  const denominator = nonNegativeInteger(positionDenominator.value, "skyarea denominator");
  if (denominator <= 0) throw new Error("skyarea denominator must be positive");
  const positionNumerator = nonNegativeInteger(position.value, "skyarea position");
  const widthNumerator = nonNegativeInteger(width.value, "skyarea width");
  return {
    center: rational(positionNumerator, denominator),
    width: rational(widthNumerator, denominator),
  };
}

function findOrCreateSkyAreaNote(
  groups: Map<number, SkyAreaNote>,
  explicitId: number,
  segment: SkyAreaSegment,
): SkyAreaNote {
  let group = groups.get(explicitId);
  if (!group) {
    group = { id: createId(), type: "field", segments: [], nativeGroupId: explicitId };
    groups.set(explicitId, group);
  }
  group.segments.push(segment);
  return group;
}

function pushUnknown(chart: ChartV1, warnings: string[], rawLine: string, message: string): void {
  chart.native ??= { sourceVersion: NATIVE_CHART_FORMAT_VERSION, unknownLines: [] };
  chart.native.unknownLines.push(rawLine);
  warnings.push(`${message}; line preserved: ${rawLine.trim()}`);
}

function sourceLineWithoutComment(rawLine: string): string {
  const commentIndex = rawLine.indexOf("#");
  return (commentIndex >= 0 ? rawLine.slice(0, commentIndex) : rawLine).trim().replace(/;$/, "").trim();
}

export function parseNativeChart(text: string, difficulty: Difficulty = "forbidden"): NativeChartParseResult {
  const chart = createEmptyChart(difficulty);
  chart.native = { sourceVersion: NATIVE_CHART_FORMAT_VERSION, unknownLines: [] };
  const warnings: string[] = [];
  const explicitGroups = new Map<number, SkyAreaNote>();
  let headerSeen = false;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = sourceLineWithoutComment(rawLine);
    if (!line) continue;
    const match = /^([A-Za-z_][A-Za-z0-9_]*)\s*\((.*)\)$/.exec(line);
    if (!match) {
      pushUnknown(chart, warnings, rawLine, "Unrecognised native chart line");
      continue;
    }
    const [, name, rawArgs] = match;
    try {
      const args = parseArgs(rawArgs);
      switch (name) {
        case "chart": {
          requireArity(name, args, 2);
          const bpmMicro = bpmNumberToMicro(arg(args, 0, name).value);
          if (bpmMicro <= 0) throw new Error("chart BPM is below micro-BPM precision");
          const beats = parseNativeRational(arg(args, 1, name).raw);
          if (beats.numerator <= 0) throw new Error("chart beats must be positive");
          // A rejected header is retained verbatim. Its tempo and meter must
          // not override the last valid header or alter sustain compilation.
          chart.baseTiming.bpmMicro = bpmMicro;
          chart.baseTiming.beats = beats;
          if (headerSeen) warnings.push("Multiple chart headers found; the last header wins");
          headerSeen = true;
          break;
        }
        case "bpm": {
          requireArity(name, args, 3);
          const beats = parseNativeRational(arg(args, 2, name).raw);
          if (beats.numerator <= 0) throw new Error("bpm beats must be positive");
          const bpmMicro = bpmNumberToMicro(arg(args, 1, name).value);
          if (bpmMicro <= 0) throw new Error("bpm is below micro-BPM precision");
          chart.events.push({
            id: createId(),
            type: "tempo",
            timeUs: timeMsToUs(arg(args, 0, name).value, `${name} time`),
            bpmMicro,
            beats,
          });
          break;
        }
        case "track": {
          requireArity(name, args, 2);
          const multiplier = arg(args, 1, name).value;
          if (multiplier <= 0) throw new Error("track multiplier must be positive");
          const multiplierMicro = Math.round(multiplier * 1_000_000);
          if (!Number.isSafeInteger(multiplierMicro) || multiplierMicro <= 0) {
            throw new Error("track multiplier is outside safe fixed-point precision");
          }
          chart.events.push({
            id: createId(),
            type: "scroll-speed",
            timeUs: timeMsToUs(arg(args, 0, name).value, `${name} time`),
            multiplierMicro,
          });
          break;
        }
        case "lane": {
          requireArity(name, args, 3);
          chart.events.push({
            id: createId(),
            type: "lane-visibility",
            timeUs: timeMsToUs(arg(args, 0, name).value, `${name} time`),
            lane: laneIndex(arg(args, 1, name).value, "lane index"),
            enabled: binaryFlag(arg(args, 2, name).value, "lane enabled"),
          });
          break;
        }
        case "tap": {
          requireArity(name, args, 3);
          chart.notes.push({
            id: createId(),
            type: "tap",
            timeUs: timeMsToUs(arg(args, 0, name).value, `${name} time`),
            laneStart: laneIndex(arg(args, 2, name).value, "tap key"),
            laneSpan: positiveInteger(arg(args, 1, name).value, "tap width"),
          });
          break;
        }
        case "hold": {
          requireArity(name, args, 4);
          const timeUs = timeMsToUs(arg(args, 0, name).value, `${name} time`);
          const durationUs = timeMsToUs(arg(args, 3, name).value, `${name} length`);
          if (durationUs <= 0) throw new Error("hold length must be positive");
          if (!Number.isSafeInteger(timeUs + durationUs)) {
            throw new Error("hold end time is outside safe integer precision");
          }
          chart.notes.push({
            id: createId(),
            type: "hold",
            timeUs,
            laneStart: laneIndex(arg(args, 1, name).value, "hold key"),
            laneSpan: positiveInteger(arg(args, 2, name).value, "hold width"),
            durationUs,
          });
          break;
        }
        case "flick": {
          requireArity(name, args, 5);
          const code = nonNegativeInteger(arg(args, 4, name).value, "flick direction");
          if (code !== 4 && code !== 16) {
            warnings.push(`Flick direction code ${code} is not documented; inferred as right`);
          }
          chart.notes.push({
            id: createId(),
            type: "flick",
            timeUs: timeMsToUs(arg(args, 0, name).value, `${name} time`),
            center: rational(
              nonNegativeInteger(arg(args, 1, name).value, "flick position"),
              positiveInteger(arg(args, 2, name).value, "flick denominator"),
            ),
            width: rational(
              nonNegativeInteger(arg(args, 3, name).value, "flick width"),
              positiveInteger(arg(args, 2, name).value, "flick denominator"),
            ),
            direction: directionFromCode(code),
            nativeCode: code,
          });
          break;
        }
        case "skyarea": {
          requireArity(name, args, 11);
          const startUs = timeMsToUs(arg(args, 0, name).value, `${name} time`);
          const durationUs = timeMsToUs(arg(args, 9, name).value, `${name} length`);
          if (durationUs <= 0) throw new Error("skyarea length must be positive");
          const start = skyAreaPointFromNative(arg(args, 1, name), arg(args, 2, name), arg(args, 3, name));
          const end = skyAreaPointFromNative(arg(args, 4, name), arg(args, 5, name), arg(args, 6, name));
          const segment: SkyAreaSegment = {
            id: createId(),
            startUs,
            endUs: startUs + durationUs,
            start,
            end,
            leftEasing: easingFromNative(arg(args, 7, name).value),
            rightEasing: easingFromNative(arg(args, 8, name).value),
          };
          if (!Number.isSafeInteger(segment.endUs)) {
            throw new Error("skyarea end time is outside safe integer precision");
          }
          const explicitId = nonNegativeInteger(arg(args, 10, name).value, "skyarea group id");
          findOrCreateSkyAreaNote(explicitGroups, explicitId, segment);
          break;
        }
        default:
          pushUnknown(chart, warnings, rawLine, `Unsupported native command ${name}`);
      }
    } catch (error) {
      pushUnknown(
        chart,
        warnings,
        rawLine,
        `Could not parse ${name}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  if (!headerSeen) warnings.push("Native chart has no chart(bpm,beats) header; defaults were used");
  for (const group of explicitGroups.values()) {
    group.segments.sort((left, right) => left.startUs - right.startUs);
  }
  chart.notes.push(...explicitGroups.values());
  chart.notes.sort((a, b) => {
    const aTime = a.type === "field" ? (a.segments[0]?.startUs ?? 0) : a.timeUs;
    const bTime = b.type === "field" ? (b.segments[0]?.startUs ?? 0) : b.timeUs;
    return aTime - bTime;
  });
  chart.events.sort((a, b) => a.timeUs - b.timeUs);
  return { chart, warnings };
}

function gcd(a: number, b: number): number {
  let left = Math.abs(a);
  let right = Math.abs(b);
  while (right !== 0) [left, right] = [right, left % right];
  return left || 1;
}

function lcm(a: number, b: number): number {
  return Math.abs((a / gcd(a, b)) * b);
}

interface NativeSkyPair {
  position: number;
  denominator: number;
  width: number;
  exact: boolean;
  /** Larger left/right boundary shift introduced by the export. */
  boundaryShift: number;
}

function absBigInt(value: bigint): bigint {
  return value < 0n ? -value : value;
}

function floorDivisionBigInt(numerator: bigint, denominator: bigint): bigint {
  const quotient = numerator / denominator;
  return numerator % denominator !== 0n && (numerator < 0n) !== (denominator < 0n)
    ? quotient - 1n
    : quotient;
}

function roundHalfUpBigInt(numerator: bigint, denominator: bigint): bigint {
  return floorDivisionBigInt(2n * numerator + denominator, 2n * denominator);
}

/**
 * Native SKY rows share one denominator between position and width. A pair whose stored
 * denominators fit the compact display limit is written unchanged. Any other pair becomes the
 * closest pair on one common denominator up to that limit, measured by the larger boundary
 * shift; the search never introduces a width or boundary violation the source did not already
 * have, and ties keep the smallest denominator.
 */
function commonNativePair(center: Rational, width: Rational): NativeSkyPair {
  const storedDenominator = lcm(center.denominator, width.denominator);
  if (storedDenominator <= COMPACT_RATIONAL_MAX_DENOMINATOR) {
    return {
      position: center.numerator * (storedDenominator / center.denominator),
      denominator: storedDenominator,
      width: width.numerator * (storedDenominator / width.denominator),
      exact: true,
      boundaryShift: 0,
    };
  }

  const normalizedCenter = rational(center.numerator, center.denominator);
  const normalizedWidth = rational(width.numerator, width.denominator);
  const centerNumerator = BigInt(normalizedCenter.numerator);
  const centerDenominator = BigInt(normalizedCenter.denominator);
  const widthNumerator = BigInt(normalizedWidth.numerator);
  const widthDenominator = BigInt(normalizedWidth.denominator);
  const keepsLeft = 2n * centerNumerator * widthDenominator >= widthNumerator * centerDenominator;
  const keepsRight = 2n * centerNumerator * widthDenominator + widthNumerator * centerDenominator
    <= 2n * centerDenominator * widthDenominator;
  let best: { position: bigint; width: bigint; denominator: bigint; shift: bigint } | undefined;
  for (let candidate = 1; candidate <= COMPACT_RATIONAL_MAX_DENOMINATOR; candidate += 1) {
    const denominator = BigInt(candidate);
    let widthUnits = roundHalfUpBigInt(widthNumerator * denominator, widthDenominator);
    if (widthNumerator > 0n && widthUnits < 1n) widthUnits = 1n;
    if (widthNumerator <= widthDenominator && widthUnits > denominator) widthUnits = denominator;
    const minimumPosition = floorDivisionBigInt(widthUnits + 1n, 2n);
    const maximumPosition = floorDivisionBigInt(2n * denominator - widthUnits, 2n);
    let positionUnits = roundHalfUpBigInt(centerNumerator * denominator, centerDenominator);
    if (keepsLeft && positionUnits < minimumPosition) positionUnits = minimumPosition;
    if (keepsRight && positionUnits > maximumPosition) positionUnits = maximumPosition;
    if ((keepsLeft && positionUnits < minimumPosition)
      || (keepsRight && positionUnits > maximumPosition)) continue;
    // |Δcenter| + |Δwidth| / 2, scaled by 2 * centerDenominator * widthDenominator * denominator.
    const shift = 2n * absBigInt(positionUnits * centerDenominator - centerNumerator * denominator)
      * widthDenominator
      + absBigInt(widthUnits * widthDenominator - widthNumerator * denominator) * centerDenominator;
    if (!best || shift * best.denominator < best.shift * denominator) {
      best = { position: positionUnits, width: widthUnits, denominator, shift };
    }
  }
  // Denominator 2 always admits a pair inside the source's own constraints.
  const result = best!;
  return {
    position: Number(result.position),
    denominator: Number(result.denominator),
    width: Number(result.width),
    exact: result.shift === 0n,
    boundaryShift: Number(result.shift)
      / (2 * normalizedCenter.denominator * normalizedWidth.denominator * Number(result.denominator)),
  };
}

function allocateNativeGroupIds(chart: ChartV1): Map<string, number> {
  const result = new Map<string, number>();
  const used = new Set<number>();
  for (const note of chart.notes) {
    if (note.type !== "field" || note.nativeGroupId === undefined) continue;
    if (Number.isInteger(note.nativeGroupId) && note.nativeGroupId >= 0) {
      used.add(note.nativeGroupId);
      result.set(note.id, note.nativeGroupId);
    }
  }
  let next = 0;
  for (const note of chart.notes) {
    if (note.type !== "field" || result.has(note.id)) continue;
    while (used.has(next)) next += 1;
    result.set(note.id, next);
    used.add(next);
    next += 1;
  }
  return result;
}

export function exportNativeChart(chart: ChartV1): NativeChartExportResult {
  const warnings: string[] = [];
  const entries: Array<{ timeUs: number; order: number; line: string }> = [];
  const groupIds = allocateNativeGroupIds(chart);
  let order = 0;
  let approximatedSkyPoints = 0;
  let largestSkyBoundaryShift = 0;

  const add = (timeUs: number, line: string) => {
    entries.push({ timeUs, order, line });
    order += 1;
  };
  const nativeSkyPair = (center: Rational, width: Rational): string => {
    const pair = commonNativePair(center, width);
    if (!pair.exact) {
      approximatedSkyPoints += 1;
      largestSkyBoundaryShift = Math.max(largestSkyBoundaryShift, pair.boundaryShift);
    }
    return `${pair.position},${pair.denominator},${pair.width}`;
  };

  for (const note of chart.notes) {
    if (note.type === "tap") {
      add(
        note.timeUs,
        `tap(${timeUsToMs(note.timeUs, "Tap time", warnings)},${note.laneSpan},${note.laneStart})`,
      );
    } else if (note.type === "hold") {
      add(
        note.timeUs,
        `hold(${timeUsToMs(note.timeUs, "Hold time", warnings)},${note.laneStart},${note.laneSpan},${timeUsToMs(note.durationUs, "Hold length", warnings, 1)})`,
      );
    } else if (note.type === "flick") {
      const pair = nativeSkyPair(note.center, note.width);
      const code = nativeFlickDirectionCode(note.direction, note.nativeCode);
      if (code !== 4 && code !== 16) {
        warnings.push(`Flick direction code ${code} is not documented; it was preserved in native output`);
      }
      add(
        note.timeUs,
        `flick(${timeUsToMs(note.timeUs, "Flick time", warnings)},${pair},${code})`,
      );
    } else {
      const groupId = groupIds.get(note.id)!;
      note.segments.forEach((segment) => {
        const start = nativeSkyPair(segment.start.center, segment.start.width);
        const end = nativeSkyPair(segment.end.center, segment.end.width);
        add(
          segment.startUs,
          `skyarea(${timeUsToMs(segment.startUs, "Skyarea time", warnings)},${start},${end},${EASING_TO_NATIVE[segment.leftEasing]},${EASING_TO_NATIVE[segment.rightEasing]},${timeUsToMs(segment.endUs - segment.startUs, "Skyarea length", warnings, 1)},${groupId})`,
        );
      });
    }
  }
  if (approximatedSkyPoints > 0) {
    warnings.push(`${approximatedSkyPoints} Flick/SkyArea horizontal points need a native denominator above ${COMPACT_RATIONAL_MAX_DENOMINATOR}; exported the nearest values with a common denominator of at most ${COMPACT_RATIONAL_MAX_DENOMINATOR} (largest boundary shift ${largestSkyBoundaryShift.toPrecision(3)})`);
  }

  for (const event of chart.events) {
    if (event.type === "tempo") {
      const beats = nativeBeatsDecimal(event.beats);
      if (!beats.exact) warnings.push(`Tempo beats ${event.beats.numerator}/${event.beats.denominator} is not exactly representable as a native decimal; rounded to ${beats.text}`);
      add(
        event.timeUs,
        `bpm(${timeUsToMs(event.timeUs, "BPM time", warnings)},${bpmMicroToNativeDecimal(event.bpmMicro)},${beats.text})`,
      );
    } else if (event.type === "scroll-speed") {
      add(
        event.timeUs,
        `track(${timeUsToMs(event.timeUs, "Track time", warnings)},${trackMultiplierMicroToNativeDecimal(event.multiplierMicro)})`,
      );
    } else {
      add(
        event.timeUs,
        `lane(${timeUsToMs(event.timeUs, "Lane time", warnings)},${event.lane},${event.enabled ? 1 : 0})`,
      );
    }
  }

  const baseBeats = nativeBeatsDecimal(chart.baseTiming.beats);
  if (!baseBeats.exact) warnings.push(`Chart beats ${chart.baseTiming.beats.numerator}/${chart.baseTiming.beats.denominator} is not exactly representable as a native decimal; rounded to ${baseBeats.text}`);
  entries.sort((left, right) => left.timeUs - right.timeUs || left.order - right.order);
  const lines = [
    `chart(${bpmMicroToNativeDecimal(chart.baseTiming.bpmMicro)},${baseBeats.text})`,
    ...entries.map((entry) => entry.line),
  ];
  if (chart.native?.unknownLines.length) {
    warnings.push(`${chart.native.unknownLines.length} unknown or unsupported native lines were appended unchanged`);
    lines.push(...chart.native.unknownLines);
  }
  return { text: `${lines.join("\n")}\n`, warnings };
}
