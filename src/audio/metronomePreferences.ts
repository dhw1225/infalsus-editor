export const DEFAULT_METRONOME_VOLUME = 0.6;
export const METRONOME_VOLUME_STORAGE_KEY = "infalsus-editor.metronome-volume";

export function normalizeMetronomeVolume(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : DEFAULT_METRONOME_VOLUME;
}

function browserStorage(): Storage | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

export function loadMetronomeVolume(storage = browserStorage()): number {
  if (!storage) return DEFAULT_METRONOME_VOLUME;
  try {
    const raw = storage.getItem(METRONOME_VOLUME_STORAGE_KEY);
    return raw === null || raw.trim() === ""
      ? DEFAULT_METRONOME_VOLUME
      : normalizeMetronomeVolume(Number(raw));
  } catch {
    return DEFAULT_METRONOME_VOLUME;
  }
}

export function saveMetronomeVolume(value: number, storage = browserStorage()): number {
  const normalized = normalizeMetronomeVolume(value);
  try {
    storage?.setItem(METRONOME_VOLUME_STORAGE_KEY, String(normalized));
  } catch {
    // Device preferences are best-effort in restricted browser contexts.
  }
  return normalized;
}
