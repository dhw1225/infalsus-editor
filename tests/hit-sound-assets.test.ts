import { describe, expect, it, vi } from "vitest";
import {
  HIT_SOUND_ASSET_FILES,
  HIT_SOUND_GAIN_BY_KIND,
  loadHitSoundBuffer,
} from "../src/audio/hitSoundAssets";
import {
  DEFAULT_HIT_SOUND_VOLUME,
  HIT_SOUND_VOLUME_STORAGE_KEY,
  loadHitSoundVolume,
  saveHitSoundVolume,
} from "../src/audio/hitSoundPreferences";

describe("provided hit-sound assets", () => {
  it("covers every event kind and prefers OGG before WAV", async () => {
    const requested: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      requested.push(url);
      if (url.endsWith(".ogg")) return { ok: false };
      return { ok: true, arrayBuffer: async () => new ArrayBuffer(4) };
    }));
    const context = {
      decodeAudioData: vi.fn(async () => ({ duration: 1 })),
    } as unknown as AudioContext;

    for (const kind of Object.keys(HIT_SOUND_ASSET_FILES) as Array<keyof typeof HIT_SOUND_ASSET_FILES>) {
      await expect(loadHitSoundBuffer(context, kind)).resolves.toEqual({ duration: 1 });
    }
    expect(requested).toHaveLength(Object.keys(HIT_SOUND_ASSET_FILES).length * 2);
    expect(requested.every((url, index) => index % 2 === 0 ? url.endsWith(".ogg") : url.endsWith(".wav")))
      .toBe(true);
    vi.unstubAllGlobals();
  });

  it("reduces only the persistent SkyArea sound", () => {
    expect(HIT_SOUND_GAIN_BY_KIND["sky-area"]).toBe(0.6);
    expect(Object.entries(HIT_SOUND_GAIN_BY_KIND)
      .filter(([kind]) => kind !== "sky-area")
      .every(([, gain]) => gain === 1)).toBe(true);
  });

  it("reports an unavailable asset after both formats fail", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false })));
    const context = {} as AudioContext;
    await expect(loadHitSoundBuffer(context, "floor")).rejects.toThrow("floor_note_hit.wav");
    vi.unstubAllGlobals();
  });
});

describe("device hit-sound preference", () => {
  it("defaults invalid values and persists normalized values", () => {
    localStorage.removeItem(HIT_SOUND_VOLUME_STORAGE_KEY);
    expect(loadHitSoundVolume(localStorage)).toBe(DEFAULT_HIT_SOUND_VOLUME);
    localStorage.setItem(HIT_SOUND_VOLUME_STORAGE_KEY, "not-a-number");
    expect(loadHitSoundVolume(localStorage)).toBe(DEFAULT_HIT_SOUND_VOLUME);
    expect(saveHitSoundVolume(1.5, localStorage)).toBe(1);
    expect(loadHitSoundVolume(localStorage)).toBe(1);
    expect(saveHitSoundVolume(-0.5, localStorage)).toBe(0);
    expect(loadHitSoundVolume(localStorage)).toBe(0);
  });
});
