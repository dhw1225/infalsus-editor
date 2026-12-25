import { z } from "zod";
import { MODES } from "../core/playtest/rules";

// The browser storage slot and application schema stay stable. The nested
// playtest record carries its own version on both browser and desktop.
export const PLAYTEST_STORAGE_KEY = "infalsus-editor.playtest.v1";
export const MAX_OFFSET_US = 300_000;
export const MAX_AUDIO_OFFSET_US = 1_000_000;
export const HIT_SOUND_MUTE_US = 100_000;

/** The release settings page specifies an inclusive ±100 ms boundary. */
export function hitSoundsMuted(audioOffsetUs: number): boolean {
  return Math.abs(audioOffsetUs) >= HIT_SOUND_MUTE_US;
}

const offset = z.number().int().min(-MAX_OFFSET_US).max(MAX_OFFSET_US);
const volume = z.number().min(0).max(1);

export function bindable(code: string): boolean {
  return /^(Key[A-Z]|Digit\d|Shift(Left|Right)|Space|Numpad(\d|Add|Subtract|Divide|Multiply|Decimal)|Arrow(Up|Down|Left|Right)|Backquote|Minus|Equal|Bracket(Left|Right)|Backslash|IntlBackslash|Comma|Period|Slash|Semicolon|Quote)$/.test(code);
}

export function keyName(code: string): string {
  const names: Record<string, string> = {
    ShiftLeft: "左 Shift", ShiftRight: "右 Shift", Space: "空格",
    ArrowLeft: "←", ArrowUp: "↑", ArrowRight: "→", ArrowDown: "↓",
    Minus: "-", Equal: "=", BracketLeft: "[", BracketRight: "]", Backslash: "\\",
    Comma: ",", Period: ".", Slash: "/", Semicolon: ";", Quote: "'", Backquote: "`",
  };
  return names[code] ?? code.replace(/^(Key|Digit)/, "").replace("Numpad", "Num ");
}

const preferencesV2 = z.object({
  version: z.literal(2),
  bindings: z.array(z.array(z.string().refine(bindable)).min(1).max(2)).length(6)
    .refine((lanes) => new Set(lanes.flat()).size === lanes.flat().length, "同一物理键只能分配一次"),
  mode: z.enum(MODES),
  pointerMode: z.enum(["relative", "absolute"]),
  sensitivity: z.number().min(0.01).max(5),
  audioOffsetUs: z.number().int().min(-MAX_AUDIO_OFFSET_US).max(MAX_AUDIO_OFFSET_US).multipleOf(1000),
  inputOffsetUs: offset,
  visualOffsetUs: offset,
  prerollUs: z.number().int().min(0).max(10_000_000),
  hud: z.enum(["full", "compact", "off"]),
  earlyLate: z.boolean(),
  reducedMotion: z.boolean(),
  musicVolume: volume,
  feedbackVolume: volume,
  metronome: z.boolean(),
}).strict();

const preferencesV1 = preferencesV2.extend({
  version: z.literal(1),
  sensitivity: z.number().min(0.05).max(5),
  audioOffsetUs: offset,
});

const preferencesV3 = preferencesV2.extend({
  version: z.literal(3),
  masterVolume: volume,
  tapVolume: volume,
  holdVolume: volume,
  flickVolume: volume,
  skyVolume: volume,
  keyHints: z.enum(["always", "start", "off"]),
  earlyLatePosition: z.enum(["default", "high", "center"]),
  exactEarlyLate: z.boolean(),
  mirror: z.boolean(),
});

const preferencesV4 = preferencesV3.extend({
  version: z.literal(4),
  unadjustedMovement: z.boolean(),
});

export type PlaytestPreferences = z.infer<typeof preferencesV4>;

const newDefaults = {
  masterVolume: 1, tapVolume: 1, holdVolume: 1, flickVolume: 1, skyVolume: 1,
  keyHints: "start", earlyLatePosition: "default", exactEarlyLate: true, mirror: false,
} as const;

export const playtestPreferencesSchema = z.discriminatedUnion("version", [
  preferencesV4, preferencesV3, preferencesV2, preferencesV1,
]).transform((prefs): PlaytestPreferences => {
  if (prefs.version === 4) return prefs;
  if (prefs.version === 3) return { ...prefs, version: 4, unadjustedMovement: true };
  // Only the first implementation stored music delay. Preserve v2's sign,
  // both versions' existing gain levels and their always-visible key hints.
  let { audioOffsetUs } = prefs;
  if (prefs.version === 1) {
    const ms = Math.round(Math.abs(audioOffsetUs) / 1000);
    audioOffsetUs = -Math.sign(audioOffsetUs) * ms * 1000 || 0;
  }
  return { ...prefs, ...newDefaults, version: 4, unadjustedMovement: true, audioOffsetUs, keyHints: "always" };
});

export const DEFAULT_PLAYTEST: PlaytestPreferences = {
  ...newDefaults,
  version: 4, unadjustedMovement: true,
  bindings: [["ShiftLeft"], ["KeyA"], ["KeyS"], ["KeyD"], ["KeyF"], ["Space"]],
  mode: "manual", pointerMode: "relative", sensitivity: 1,
  audioOffsetUs: 0, inputOffsetUs: 0, visualOffsetUs: 0, prerollUs: 2_000_000,
  hud: "full", earlyLate: true, reducedMotion: false,
  musicVolume: 0.85, feedbackVolume: 0.55, metronome: false,
};

export function assignKey(bindings: string[][], lane: number, slot: number, code?: string): string[][] {
  if (code && !bindable(code)) throw new Error("请选择字母、数字、符号、方向键、Shift 或空格。");
  if (code) {
    const owner = bindings.findIndex((keys) => keys.includes(code));
    if (owner !== -1 && bindings[lane]?.[slot] !== code) {
      throw new Error(keyName(code) + " 已分配给第 " + (owner + 1) + " 轨。请先更换该键。");
    }
  }
  const next = bindings.map((keys) => keys.slice());
  if (code) next[lane][slot] = code;
  else if (slot === 1) next[lane].splice(1);
  return next;
}
