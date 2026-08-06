export const DEFAULT_HIT_SOUND_VOLUME = 0.7;
export const HIT_SOUND_VOLUME_STORAGE_KEY = "infalsus-editor.hit-sound-volume";

export function normalizeHitSoundVolume(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : DEFAULT_HIT_SOUND_VOLUME;
}

function browserStorage(): Storage | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

export function loadHitSoundVolume(storage = browserStorage()): number {
  if (!storage) return DEFAULT_HIT_SOUND_VOLUME;
  try {
    const raw = storage.getItem(HIT_SOUND_VOLUME_STORAGE_KEY);
    if (raw === null || raw.trim() === "") return DEFAULT_HIT_SOUND_VOLUME;
    return normalizeHitSoundVolume(Number(raw));
  } catch {
    return DEFAULT_HIT_SOUND_VOLUME;
  }
}

export function saveHitSoundVolume(value: number, storage = browserStorage()): number {
  const normalized = normalizeHitSoundVolume(value);
  try {
    storage?.setItem(HIT_SOUND_VOLUME_STORAGE_KEY, String(normalized));
  } catch {
    // Device preferences are best-effort in restricted browser contexts.
  }
  return normalized;
}
