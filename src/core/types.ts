export const SCHEMA_VERSION = 1 as const;
export const SKY_TRACK_MIN = 0;
export const SKY_TRACK_MAX = 1;

export type Difficulty = "minimal" | "evolved" | "ultimate" | "forbidden";
export type Tool =
  | "select"
  | "tap"
  | "hold"
  | "flick-left"
  | "flick-right"
  | "field"
  | "tempo"
  | "scroll"
  | "lane";

export interface Rational {
  numerator: number;
  denominator: number;
}

export type Easing = "linear" | "ease-in" | "ease-out";
export type FlickDirection = "left" | "right";

export interface ProjectMetadata {
  title: string;
  artist: string;
  charter: string;
  illustrator: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectAssetRefs {
  audio?: string;
  jacket?: string;
}

export interface ChartReference {
  difficulty: Difficulty;
  chartFile: string;
}

export interface ProjectManifestV1 {
  schemaVersion: typeof SCHEMA_VERSION;
  projectId: string;
  metadata: ProjectMetadata;
  assets: ProjectAssetRefs;
  charts: ChartReference[];
}

export interface BaseTiming {
  /** BPM multiplied by one million. */
  bpmMicro: number;
  meterNumerator: number;
  meterDenominator: number;
  /** Chart time corresponding to beat zero. */
  offsetUs: number;
}

export interface TempoEvent {
  id: string;
  type: "tempo";
  timeUs: number;
  bpmMicro: number;
  meterNumerator: number;
  meterDenominator: number;
  /** Native v3's fourth parameter; naming remains provisional. */
  phaseMode: "reset" | "continue";
}

export interface ScrollSpeedEvent {
  id: string;
  type: "scroll-speed";
  timeUs: number;
  /** Multiplier multiplied by one million. */
  multiplierMicro: number;
}

export interface LaneVisibilityEvent {
  id: string;
  type: "lane-visibility";
  timeUs: number;
  lane: number;
  enabled: boolean;
}

export type ControlEvent = TempoEvent | ScrollSpeedEvent | LaneVisibilityEvent;

interface NoteBase {
  id: string;
}

export interface TapNote extends NoteBase {
  type: "tap";
  timeUs: number;
  laneStart: number;
  laneSpan: number;
}

export interface HoldNote extends NoteBase {
  type: "hold";
  timeUs: number;
  durationUs: number;
  laneStart: number;
  laneSpan: number;
}

export interface FlickNote extends NoteBase {
  type: "flick";
  timeUs: number;
  center: Rational;
  width: Rational;
  direction: FlickDirection;
  /** Preserved when imported from native text. */
  nativeCode?: number;
}

export interface FieldPoint {
  center: Rational;
  width: Rational;
}

export interface FieldSegment {
  id: string;
  startUs: number;
  endUs: number;
  start: FieldPoint;
  end: FieldPoint;
  centerEasing: Easing;
  widthEasing: Easing;
}

export interface SkyAreaGroup extends NoteBase {
  type: "field";
  segments: FieldSegment[];
  /** Preserved explicit group identifier from native text, when present. */
  nativeGroupId?: number;
}

export type NoteV1 = TapNote | HoldNote | FlickNote | SkyAreaGroup;

export interface NativeSpcExtensions {
  sourceVersion?: string;
  unknownLines: string[];
}

export interface ChartV1 {
  schemaVersion: typeof SCHEMA_VERSION;
  chartId: string;
  difficulty: Difficulty;
  level: string;
  baseTiming: BaseTiming;
  events: ControlEvent[];
  notes: NoteV1[];
  native?: NativeSpcExtensions;
}

export interface ProjectBundleV1 {
  manifest: ProjectManifestV1;
  charts: Partial<Record<Difficulty, ChartV1>>;
}

export interface ValidationIssue {
  severity: "error" | "warning";
  code: string;
  message: string;
  objectId?: string;
}

export function noteStartUs(note: NoteV1): number {
  return note.type === "field"
    ? (note.segments.length > 0 ? Math.min(...note.segments.map((segment) => segment.startUs)) : 0)
    : note.timeUs;
}

export function noteEndUs(note: NoteV1): number {
  if (note.type === "hold") return note.timeUs + note.durationUs;
  if (note.type === "field") {
    return note.segments.length > 0
      ? Math.max(...note.segments.map((segment) => segment.endUs))
      : 0;
  }
  return note.timeUs;
}
