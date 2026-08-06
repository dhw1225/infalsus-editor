import type { HitSoundKind } from "../core";

export const HIT_SOUND_ASSET_FILES: Record<HitSoundKind, readonly string[]> = {
  floor: ["floor_note_hit.ogg", "floor_note_hit.wav"],
  side: ["side_note_hit.ogg", "side_note_hit.wav"],
  flick: ["flick_note_hit.ogg", "flick_note_hit.wav"],
  sky: ["skylane_note_hit.ogg", "skylane_note_hit.wav"],
  tick: ["basic_tick.ogg", "basic_tick.wav"],
  hold: ["hold_floor_sides.ogg", "hold_floor_sides.wav"],
  field: ["field_skylane_hold.ogg", "field_skylane_hold.wav"],
};

function assetUrl(fileName: string): string {
  return `${import.meta.env.BASE_URL}key-sounds/${fileName}`;
}

export async function loadHitSoundBuffer(
  context: AudioContext,
  kind: HitSoundKind,
): Promise<AudioBuffer> {
  let lastError: unknown;
  for (const fileName of HIT_SOUND_ASSET_FILES[kind]) {
    try {
      const response = await fetch(assetUrl(fileName));
      if (!response.ok) throw new Error(`按键音资源不可用：${fileName}`);
      const data = await response.arrayBuffer();
      return await context.decodeAudioData(data.slice(0));
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error(`无法加载按键音资源：${kind}`);
}
