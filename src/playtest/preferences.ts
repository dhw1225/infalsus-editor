import { z } from "zod";
import { MODES } from "../core/playtest/rules";

export const PLAYTEST_STORAGE_KEY = "infalsus-editor.playtest.v1";
export const MAX_OFFSET_US = 300_000;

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

export const playtestPreferencesSchema = z.object({
  version: z.literal(1),
  bindings: z.array(z.array(z.string().refine(bindable)).min(1).max(2)).length(6)
    .refine((lanes) => new Set(lanes.flat()).size === lanes.flat().length, "同一物理键只能分配一次"),
  mode: z.enum(MODES),
  pointerMode: z.enum(["relative", "absolute"]),
  sensitivity: z.number().min(0.05).max(5),
  audioOffsetUs: offset,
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

export type PlaytestPreferences = z.infer<typeof playtestPreferencesSchema>;

export const DEFAULT_PLAYTEST: PlaytestPreferences = {
  version: 1,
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
