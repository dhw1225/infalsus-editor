import { z } from "zod";
import {
  DEFAULT_HIT_SOUND_VOLUME,
  HIT_SOUND_VOLUME_STORAGE_KEY,
  normalizeHitSoundVolume,
} from "../audio/hitSoundPreferences";
import {
  DEFAULT_METRONOME_VOLUME,
  METRONOME_VOLUME_STORAGE_KEY,
  normalizeMetronomeVolume,
} from "../audio/metronomePreferences";
import {
  parsePortableProject,
  serializePortableProject,
  type ProjectBundleV1,
} from "../core";
import { SerialTaskQueue } from "./serialTaskQueue";
import { PLAYTEST_STORAGE_KEY, playtestPreferencesSchema } from "../playtest/preferences";

export const AUTOSAVE_STORAGE_KEY = "infalsus-editor.autosave.v2";
export const PREFERENCES_SCHEMA_VERSION = 1 as const;

export const LAYOUT_STORAGE_KEY = "infalsus-editor.layout.v1";

const layoutSchema = z.object({
  inspectorWidth: z.number().int().positive().optional(),
  timelineHeight: z.number().int().positive().optional(),
  inspectorCollapsed: z.boolean().optional(),
  timelineCollapsed: z.boolean().optional(),
}).strict();

export type LayoutPreferences = z.infer<typeof layoutSchema>;

export const appPreferencesV1Schema = z.object({
  schemaVersion: z.literal(PREFERENCES_SCHEMA_VERSION),
  hitSoundVolume: z.number().finite().min(0).max(1),
  metronomeVolume: z.number().finite().min(0).max(1),
  layout: layoutSchema.optional(),
  playtest: playtestPreferencesSchema.optional(),
}).strict();

export type AppPreferencesV1 = z.infer<typeof appPreferencesV1Schema>;
export type AppDataKind = "preferences" | "autosave";

export const DEFAULT_APP_PREFERENCES: AppPreferencesV1 = {
  schemaVersion: PREFERENCES_SCHEMA_VERSION,
  hitSoundVolume: DEFAULT_HIT_SOUND_VOLUME,
  metronomeVolume: DEFAULT_METRONOME_VOLUME,
};

export interface AppDataRepository {
  readonly storage: "browser" | "desktop";
  hasPreferences(): Promise<boolean>;
  hasAutosave(): Promise<boolean>;
  readPreferences(): Promise<AppPreferencesV1 | undefined>;
  writePreferences(preferences: AppPreferencesV1): Promise<void>;
  readAutosave(): Promise<ProjectBundleV1 | undefined>;
  writeAutosave(bundle: ProjectBundleV1): Promise<void>;
  clearAutosave(): Promise<void>;
}

interface RawAppDataRepository {
  readonly storage: "browser" | "desktop";
  read(kind: AppDataKind): Promise<string | undefined>;
  write(kind: AppDataKind, contents: string): Promise<void>;
  remove(kind: AppDataKind): Promise<void>;
}

function safeBrowserStorage(): Storage | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

function parsePreferences(raw: string): AppPreferencesV1 {
  const parsed = JSON.parse(raw);
  // Older files omit this independent versioned block. Isolate damaged
  // device bindings from otherwise valid layout and audio preferences.
  if (parsed?.playtest !== undefined && !playtestPreferencesSchema.safeParse(parsed.playtest).success) {
    console.warn("Ignoring invalid playtest preferences");
    delete parsed.playtest;
  }
  return appPreferencesV1Schema.parse(parsed);
}

function parseAutosave(raw: string): ProjectBundleV1 {
  return parsePortableProject(JSON.parse(raw)).bundle;
}

function createValidatedRepository(raw: RawAppDataRepository): AppDataRepository {
  const writes = new SerialTaskQueue();
  return {
    storage: raw.storage,
    async hasPreferences() {
      return (await raw.read("preferences")) !== undefined;
    },
    async hasAutosave() {
      return (await raw.read("autosave")) !== undefined;
    },
    async readPreferences() {
      try {
        const contents = await raw.read("preferences");
        if (contents === undefined) return undefined;
        return parsePreferences(contents);
      } catch (error) {
        console.warn("Ignoring invalid application preferences", error);
        return undefined;
      }
    },
    async writePreferences(preferences) {
      const validated = appPreferencesV1Schema.parse(preferences);
      await writes.run(() => raw.write("preferences", `${JSON.stringify(validated, null, 2)}\n`));
    },
    async readAutosave() {
      try {
        const contents = await raw.read("autosave");
        if (contents === undefined) return undefined;
        return parseAutosave(contents);
      } catch (error) {
        console.warn("Ignoring invalid autosave data", error);
        return undefined;
      }
    },
    async writeAutosave(bundle) {
      const contents = serializePortableProject(bundle).text;
      await writes.run(() => raw.write("autosave", contents));
    },
    async clearAutosave() {
      await writes.run(() => raw.remove("autosave"));
    },
  };
}

export function createBrowserAppDataRepository(
  storage: Storage | undefined = safeBrowserStorage(),
): AppDataRepository {
  const raw: RawAppDataRepository = {
    storage: "browser",
    async read(kind) {
      if (!storage) return undefined;
      if (kind === "autosave") return storage.getItem(AUTOSAVE_STORAGE_KEY) ?? undefined;
      const hitSound = storage.getItem(HIT_SOUND_VOLUME_STORAGE_KEY);
      const metronome = storage.getItem(METRONOME_VOLUME_STORAGE_KEY);
      const savedLayout = storage.getItem(LAYOUT_STORAGE_KEY);
      const savedPlaytest = storage.getItem(PLAYTEST_STORAGE_KEY);
      if (hitSound === null && metronome === null && savedLayout === null && savedPlaytest === null) return undefined;
      let playtest: unknown;
      if (savedPlaytest) {
        try {
          playtest = JSON.parse(savedPlaytest);
        } catch {
          console.warn("Unable to parse playtest preferences");
        }
      }
      let layout: LayoutPreferences | undefined;
      if (savedLayout) {
        try {
          layout = layoutSchema.parse(JSON.parse(savedLayout));
        } catch {
          // An invalid browser layout should not discard valid audio settings.
        }
      }
      const parsedHitSound = hitSound === null ? DEFAULT_HIT_SOUND_VOLUME : Number(hitSound);
      const parsedMetronome = metronome === null ? DEFAULT_METRONOME_VOLUME : Number(metronome);
      if (!Number.isFinite(parsedHitSound) || !Number.isFinite(parsedMetronome)) {
        throw new Error("Legacy browser preferences are not finite numbers");
      }
      return JSON.stringify({
        schemaVersion: PREFERENCES_SCHEMA_VERSION,
        hitSoundVolume: normalizeHitSoundVolume(parsedHitSound),
        metronomeVolume: normalizeMetronomeVolume(parsedMetronome),
        layout,
        playtest,
      });
    },
    async write(kind, contents) {
      if (!storage) return;
      if (kind === "autosave") {
        storage.setItem(AUTOSAVE_STORAGE_KEY, contents);
        return;
      }
      const preferences = parsePreferences(contents);
      storage.setItem(HIT_SOUND_VOLUME_STORAGE_KEY, String(preferences.hitSoundVolume));
      storage.setItem(METRONOME_VOLUME_STORAGE_KEY, String(preferences.metronomeVolume));
      if (preferences.layout) storage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(preferences.layout));
      else storage.removeItem(LAYOUT_STORAGE_KEY);
      if (preferences.playtest) storage.setItem(PLAYTEST_STORAGE_KEY, JSON.stringify(preferences.playtest));
      else storage.removeItem(PLAYTEST_STORAGE_KEY);
    },
    async remove(kind) {
      if (!storage) return;
      if (kind === "autosave") storage.removeItem(AUTOSAVE_STORAGE_KEY);
      else {
        storage.removeItem(HIT_SOUND_VOLUME_STORAGE_KEY);
        storage.removeItem(METRONOME_VOLUME_STORAGE_KEY);
        storage.removeItem(LAYOUT_STORAGE_KEY);
        storage.removeItem(PLAYTEST_STORAGE_KEY);
      }
    },
  };
  return createValidatedRepository(raw);
}

type Invoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;

export function createDesktopAppDataRepository(invoke: Invoke): AppDataRepository {
  return createValidatedRepository({
    storage: "desktop",
    async read(kind) {
      const contents = await invoke("read_app_data", { kind });
      if (contents !== null && typeof contents !== "string") {
        throw new Error(`Desktop ${kind} response is not text`);
      }
      return contents ?? undefined;
    },
    async write(kind, contents) {
      await invoke("write_app_data", { kind, contents });
    },
    async remove(kind) {
      await invoke("remove_app_data", { kind });
    },
  });
}

export async function createAppDataRepository(): Promise<AppDataRepository> {
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
    const { invoke } = await import("@tauri-apps/api/core");
    return createDesktopAppDataRepository(invoke);
  }
  return createBrowserAppDataRepository();
}

let appDataRepositoryPromise: Promise<AppDataRepository> | undefined;

export function getAppDataRepository(): Promise<AppDataRepository> {
  appDataRepositoryPromise ??= createAppDataRepository();
  return appDataRepositoryPromise;
}

function readLegacyPreferences(storage: Storage): AppPreferencesV1 | undefined {
  const hitSound = storage.getItem(HIT_SOUND_VOLUME_STORAGE_KEY);
  const metronome = storage.getItem(METRONOME_VOLUME_STORAGE_KEY);
  if (hitSound === null && metronome === null) return undefined;
  const hitSoundVolume = hitSound === null ? DEFAULT_HIT_SOUND_VOLUME : Number(hitSound);
  const metronomeVolume = metronome === null ? DEFAULT_METRONOME_VOLUME : Number(metronome);
  if (!Number.isFinite(hitSoundVolume) || !Number.isFinite(metronomeVolume)) {
    throw new Error("Legacy preferences contain an invalid number");
  }
  return appPreferencesV1Schema.parse({
    schemaVersion: PREFERENCES_SCHEMA_VERSION,
    hitSoundVolume: normalizeHitSoundVolume(hitSoundVolume),
    metronomeVolume: normalizeMetronomeVolume(metronomeVolume),
  });
}

export interface LegacyMigrationResult {
  migrated: boolean;
  warning?: string;
}

export async function migrateLegacyLocalStorage(
  repository: AppDataRepository,
  storage: Storage | undefined = safeBrowserStorage(),
): Promise<LegacyMigrationResult> {
  if (repository.storage !== "desktop" || !storage) return { migrated: false };
  try {
    const preferencesExist = await repository.hasPreferences();
    const autosaveExists = await repository.hasAutosave();
    const existingPreferences = preferencesExist ? await repository.readPreferences() : undefined;
    const existingAutosave = autosaveExists ? await repository.readAutosave() : undefined;
    const legacyPreferences = preferencesExist ? undefined : readLegacyPreferences(storage);
    const legacyAutosaveRaw = autosaveExists ? null : storage.getItem(AUTOSAVE_STORAGE_KEY);
    const legacyAutosave = legacyAutosaveRaw ? parseAutosave(legacyAutosaveRaw) : undefined;
    if (!legacyPreferences && !legacyAutosave) return { migrated: false };

    if (legacyPreferences) await repository.writePreferences(legacyPreferences);
    if (legacyAutosave) await repository.writeAutosave(legacyAutosave);

    const verifiedPreferences = legacyPreferences ? await repository.readPreferences() : existingPreferences;
    const verifiedAutosave = legacyAutosave ? await repository.readAutosave() : existingAutosave;
    if (legacyPreferences && JSON.stringify(verifiedPreferences) !== JSON.stringify(legacyPreferences)) {
      throw new Error("Preferences reread verification failed");
    }
    if (legacyAutosave && (!verifiedAutosave
      || serializePortableProject(verifiedAutosave).text !== serializePortableProject(legacyAutosave).text)) {
      throw new Error("Autosave reread verification failed");
    }

    if (legacyPreferences) {
      storage.removeItem(HIT_SOUND_VOLUME_STORAGE_KEY);
      storage.removeItem(METRONOME_VOLUME_STORAGE_KEY);
    }
    if (legacyAutosave) storage.removeItem(AUTOSAVE_STORAGE_KEY);
    return { migrated: true };
  } catch (error) {
    const warning = error instanceof Error ? error.message : String(error);
    console.warn("Unable to migrate legacy application data", error);
    return { migrated: false, warning };
  }
}
