import { describe, expect, it, vi } from "vitest";
import { createEmptyProject, serializePortableProject } from "../src/core";
import {
  appPreferencesV1Schema,
  AUTOSAVE_STORAGE_KEY,
  LAYOUT_STORAGE_KEY,
  createBrowserAppDataRepository,
  createDesktopAppDataRepository,
  migrateLegacyLocalStorage,
  PREFERENCES_SCHEMA_VERSION,
} from "../src/persistence/appDataRepository";
import { HIT_SOUND_VOLUME_STORAGE_KEY } from "../src/audio/hitSoundPreferences";
import { METRONOME_VOLUME_STORAGE_KEY } from "../src/audio/metronomePreferences";

const preferences = {
  schemaVersion: PREFERENCES_SCHEMA_VERSION,
  hitSoundVolume: 0.25,
  metronomeVolume: 0.8,
};

describe("AppPreferencesV1", () => {
  it("rejects unknown versions, extra fields and out-of-range values", () => {
    expect(appPreferencesV1Schema.safeParse(preferences).success).toBe(true);
    expect(appPreferencesV1Schema.safeParse({ ...preferences, schemaVersion: 2 }).success).toBe(false);
    expect(appPreferencesV1Schema.safeParse({ ...preferences, hitSoundVolume: 2 }).success).toBe(false);
    expect(appPreferencesV1Schema.safeParse({ ...preferences, projectPath: "C:\\chart" }).success).toBe(false);
  });
});

describe("browser AppDataRepository", () => {
  it("persists only the existing preference keys and the recovery snapshot", async () => {
    localStorage.clear();
    const repository = createBrowserAppDataRepository(localStorage);
    const bundle = createEmptyProject("minimal", "4", "Repository test");

    await repository.writePreferences(preferences);
    await repository.writeAutosave(bundle);

    await expect(repository.readPreferences()).resolves.toEqual(preferences);
    const restored = await repository.readAutosave();
    expect(restored && serializePortableProject(restored).text).toBe(serializePortableProject(bundle).text);
    expect(localStorage.getItem(HIT_SOUND_VOLUME_STORAGE_KEY)).toBe("0.25");
    expect(localStorage.getItem(METRONOME_VOLUME_STORAGE_KEY)).toBe("0.8");
    expect(localStorage.getItem(AUTOSAVE_STORAGE_KEY)).toBeTruthy();

    await repository.clearAutosave();
    await expect(repository.readAutosave()).resolves.toBeUndefined();
  });

  it("round-trips optional panel preferences separately from recovery and retains audio if layout is corrupt", async () => {
    localStorage.clear();
    const repository = createBrowserAppDataRepository(localStorage);
    const layout = { inspectorWidth: 348, inspectorCollapsed: false, timelineHeight: 195, timelineCollapsed: true };
    await repository.writePreferences({ ...preferences, layout });
    expect(localStorage.getItem(AUTOSAVE_STORAGE_KEY)).toBeNull();
    await expect(repository.readPreferences()).resolves.toEqual({ ...preferences, layout });
    expect(appPreferencesV1Schema.safeParse({ ...preferences, layout: { timelineHeight: -10 } }).success).toBe(false);
    expect(appPreferencesV1Schema.safeParse({ ...preferences, layout: { workspaceMode: "focus" } }).success).toBe(false);
    localStorage.setItem(LAYOUT_STORAGE_KEY, "{bad");
    await expect(repository.readPreferences()).resolves.toEqual(preferences);
    await repository.writePreferences(preferences);
    expect(localStorage.getItem(LAYOUT_STORAGE_KEY)).toBeNull();
  });

  it("ignores damaged values without replacing them", async () => {
    localStorage.clear();
    localStorage.setItem(HIT_SOUND_VOLUME_STORAGE_KEY, "not-a-number");
    const repository = createBrowserAppDataRepository(localStorage);
    await expect(repository.readPreferences()).resolves.toBeUndefined();
    expect(localStorage.getItem(HIT_SOUND_VOLUME_STORAGE_KEY)).toBe("not-a-number");
  });
});

describe("desktop AppDataRepository", () => {
  it("uses fixed enum commands and keeps FIFO writes usable after a failure", async () => {
    const files = new Map<string, string>();
    const calls: string[] = [];
    let rejectFirstWrite = true;
    const invoke = vi.fn(async <T>(command: string, args?: Record<string, unknown>) => {
      calls.push(`${command}:${String(args?.kind)}`);
      if (command === "write_app_data") {
        if (rejectFirstWrite) {
          rejectFirstWrite = false;
          throw new Error("disk full");
        }
        files.set(String(args?.kind), String(args?.contents));
      } else if (command === "read_app_data") {
        return (files.get(String(args?.kind)) ?? null) as T;
      } else if (command === "remove_app_data") {
        files.delete(String(args?.kind));
      }
      return undefined as T;
    });
    const repository = createDesktopAppDataRepository(invoke);
    const failed = repository.writePreferences(preferences);
    const recovered = repository.writePreferences({ ...preferences, hitSoundVolume: 0.5 });

    await expect(failed).rejects.toThrow("disk full");
    await expect(recovered).resolves.toBeUndefined();
    await expect(repository.readPreferences()).resolves.toEqual({ ...preferences, hitSoundVolume: 0.5 });
    expect(calls.slice(0, 2)).toEqual([
      "write_app_data:preferences",
      "write_app_data:preferences",
    ]);
    expect(invoke.mock.calls.every(([, args]) => !args || !("path" in args))).toBe(true);
  });
});

describe("legacy desktop migration", () => {
  it("clears old keys only after disk reread verification succeeds", async () => {
    localStorage.clear();
    localStorage.setItem(HIT_SOUND_VOLUME_STORAGE_KEY, "0.4");
    localStorage.setItem(METRONOME_VOLUME_STORAGE_KEY, "0.6");
    const bundle = createEmptyProject("minimal", "5", "Legacy chart");
    const browser = createBrowserAppDataRepository(localStorage);
    await browser.writeAutosave(bundle);

    const files = new Map<string, string>();
    const desktop = createDesktopAppDataRepository(async <T>(command: string, args?: Record<string, unknown>) => {
      const kind = String(args?.kind);
      if (command === "read_app_data") return (files.get(kind) ?? null) as T;
      if (command === "write_app_data") files.set(kind, String(args?.contents));
      if (command === "remove_app_data") files.delete(kind);
      return undefined as T;
    });

    await expect(migrateLegacyLocalStorage(desktop, localStorage)).resolves.toEqual({ migrated: true });
    expect(localStorage.getItem(HIT_SOUND_VOLUME_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem(METRONOME_VOLUME_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem(AUTOSAVE_STORAGE_KEY)).toBeNull();
    await expect(desktop.readPreferences()).resolves.toEqual({
      schemaVersion: 1,
      hitSoundVolume: 0.4,
      metronomeVolume: 0.6,
    });
    const restored = await desktop.readAutosave();
    expect(restored && serializePortableProject(restored).text).toBe(serializePortableProject(bundle).text);
  });

  it("retains all legacy keys when a desktop write fails", async () => {
    localStorage.clear();
    localStorage.setItem(HIT_SOUND_VOLUME_STORAGE_KEY, "0.4");
    localStorage.setItem(METRONOME_VOLUME_STORAGE_KEY, "0.6");
    const desktop = createDesktopAppDataRepository(async <T>(command: string) => {
      if (command === "read_app_data") return null as T;
      throw new Error("permission denied");
    });

    const result = await migrateLegacyLocalStorage(desktop, localStorage);
    expect(result.migrated).toBe(false);
    expect(result.warning).toMatch(/permission denied/);
    expect(localStorage.getItem(HIT_SOUND_VOLUME_STORAGE_KEY)).toBe("0.4");
    expect(localStorage.getItem(METRONOME_VOLUME_STORAGE_KEY)).toBe("0.6");
  });

  it("does not overwrite a damaged desktop target that already exists", async () => {
    localStorage.clear();
    localStorage.setItem(HIT_SOUND_VOLUME_STORAGE_KEY, "0.4");
    localStorage.setItem(METRONOME_VOLUME_STORAGE_KEY, "0.6");
    const writes = vi.fn();
    const desktop = createDesktopAppDataRepository(async (command: string, args?: Record<string, unknown>) => {
      if (command === "read_app_data" && args?.kind === "preferences") return "{damaged";
      if (command === "read_app_data") return null;
      if (command === "write_app_data") writes();
      return undefined;
    });

    await expect(migrateLegacyLocalStorage(desktop, localStorage)).resolves.toEqual({ migrated: false });
    expect(writes).not.toHaveBeenCalled();
    expect(localStorage.getItem(HIT_SOUND_VOLUME_STORAGE_KEY)).toBe("0.4");
    expect(localStorage.getItem(METRONOME_VOLUME_STORAGE_KEY)).toBe("0.6");
  });
});
