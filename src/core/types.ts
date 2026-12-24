export const SCHEMA_VERSION = 2 as const;
export const NATIVE_CHART_FORMAT_VERSION = "native-v1" as const;
export const SKY_TRACK_MIN = 0;
export const SKY_TRACK_MAX = 1;

export type Difficulty = "minimal" | "evolved" | "ultimate" | "forbidden";
export type Tool =
  | "select"
  | "time-range"
  | "tap"
  | "hold"
  | "flick-left"
  | "flick-right"
  | "sky-area"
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
  /** Direct sibling filename in the project directory. */
  audio?: string;
  /** Direct sibling filename in the project directory. */
  jacket?: string;
}

export interface ChartReference {
  difficulty: Difficulty;
  /** Direct sibling filename, normally `<difficulty>.spc`. */
  chartFile: string;
  level: string;
  editorExtensions?: ChartEditorExtensions;
}

export interface LaneVisibilityExtension {
  /** Compatibility mirror for the native `lane(timeMs,lane,enabled)` command. */
  timeUs: number;
  lane: number;
  enabled: boolean;
}

export interface ChartEditorExtensions {
  /** Native chart text has no audio/beat-zero offset field. */
  offsetUs: number;
  /** With this marker, even an empty set of native lane rows is authoritative. */
  laneVisibilitySource?: "spc";
  /** Legacy manifest mirror retained for projects created before native lane support. */
  laneVisibility: LaneVisibilityExtension[];
}

export interface ProjectManifestV2 {
  schemaVersion: typeof SCHEMA_VERSION;
  projectId: string;
  metadata: ProjectMetadata;
  assets: ProjectAssetRefs;
  charts: ChartReference[];
}

export interface BaseTiming {
  /** BPM multiplied by one million. */
  bpmMicro: number;
  /** Native chart `beats` value, retained as an exact rational. */
  beats: Rational;
  /** Chart time corresponding to beat zero. */
  offsetUs: number;
}

export interface TempoEvent {
  id: string;
  type: "tempo";
  timeUs: number;
  bpmMicro: number;
  /** Native chart `beats` value, retained as an exact rational. */
  beats: Rational;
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
  /** Native `lane(start_time,lane_index,enabled)` event, also used for editor visibility. */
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

export interface SkyAreaPoint {
  center: Rational;
  width: Rational;
}

export interface SkyAreaSegment {
  id: string;
  startUs: number;
  endUs: number;
  start: SkyAreaPoint;
  end: SkyAreaPoint;
  /** Native skyarea shape_l easing for the left boundary. */
  leftEasing: Easing;
  /** Native skyarea shape_r easing for the right boundary. */
  rightEasing: Easing;
}

export interface SkyAreaNote extends NoteBase {
  type: "field";
  segments: SkyAreaSegment[];
  /** Preserved explicit group identifier from native text, when present. */
  nativeGroupId?: number;
}

export type NoteV1 = TapNote | HoldNote | FlickNote | SkyAreaNote;

/**
 * Compatibility boundary for the native/portable DTO discriminator. Domain
 * code should use this guard instead of branching on the persisted "field"
 * value directly.
 */
export function isSkyAreaNote(note: NoteV1 | ControlEvent): note is SkyAreaNote {
  return note.type === "field";
}

export interface NativeSpcExtensions {
  sourceVersion?: string;
  unknownLines: string[];
}

export interface ChartV2 {
  schemaVersion: typeof SCHEMA_VERSION;
  chartId: string;
  difficulty: Difficulty;
  level: string;
  baseTiming: BaseTiming;
  events: ControlEvent[];
  notes: NoteV1[];
  native?: NativeSpcExtensions;
}

export interface ProjectBundleV2 {
  manifest: ProjectManifestV2;
  charts: Partial<Record<Difficulty, ChartV2>>;
}

/**
 * Internal aliases retained while the editor code moves from the JSON-only
 * naming to the native-text project model. They do not enable v1 on-disk
 * parsing; schema validation is exclusively v2.
 */
export type ProjectManifestV1 = ProjectManifestV2;
export type ChartV1 = ChartV2;
export type ProjectBundleV1 = ProjectBundleV2;

export interface ValidationIssue {
  severity: "error" | "warning";
  code: string;
  message: string;
  objectId?: string;
}

export function noteStartUs(note: NoteV1): number {
  return isSkyAreaNote(note)
    ? (note.segments.length > 0 ? Math.min(...note.segments.map((segment) => segment.startUs)) : 0)
    : note.timeUs;
}

export function noteEndUs(note: NoteV1): number {
  if (note.type === "hold") return note.timeUs + note.durationUs;
  if (isSkyAreaNote(note)) {
    return note.segments.length > 0
      ? Math.max(...note.segments.map((segment) => segment.endUs))
      : 0;
  }
  return note.timeUs;
}
