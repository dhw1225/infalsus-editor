import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearAutosave,
  isSupportedJacketFileName,
  isValidWindowsProjectFolderName,
  MAX_NATIVE_CHART_BYTES,
  MAX_PORTABLE_PROJECT_BYTES,
  parsePortableProjectWithWarnings,
  readNativeChartFile,
  suggestProjectFolderName,
} from "../src/persistence/projectPersistence";

afterEach(() => vi.unstubAllGlobals());

describe("desktop project folder names", () => {
  it("preserves valid Unicode names and suggests a separate safe folder name", () => {
    expect(isValidWindowsProjectFolderName("星空谱面 B")).toBe(true);
    expect(suggestProjectFolderName("星空谱面 B")).toBe("星空谱面 B");
    expect(suggestProjectFolderName("Project: B?")).toBe("Project- B-");
  });

  it("rejects Windows reserved names and trailing dots without changing the project title", () => {
    expect(isValidWindowsProjectFolderName("CON")).toBe(false);
    expect(isValidWindowsProjectFolderName("LPT1.txt")).toBe(false);
    expect(isValidWindowsProjectFolderName("Project. ")).toBe(false);
    expect(suggestProjectFolderName("CON")).toBe("_CON");
    expect(suggestProjectFolderName("Project. ")).toBe("Project");
  });
});

describe("jacket file names", () => {
  it("accepts PNG, JPEG and WebP only", () => {
    expect(isSupportedJacketFileName("jacket.PNG")).toBe(true);
    expect(isSupportedJacketFileName("jacket.jpeg")).toBe(true);
    expect(isSupportedJacketFileName("jacket.webp")).toBe(true);
    expect(isSupportedJacketFileName("animated.gif")).toBe(false);
    expect(isSupportedJacketFileName("vector.svg")).toBe(false);
  });
});

describe("browser persistence safety limits", () => {
  it("rejects oversized portable and native files before reading them", async () => {
    const portableText = vi.fn();
    const nativeBytes = vi.fn();
    await expect(parsePortableProjectWithWarnings({
      size: MAX_PORTABLE_PROJECT_BYTES + 1,
      text: portableText,
    } as unknown as File)).rejects.toThrow(/64 MiB/);
    await expect(readNativeChartFile({
      name: "huge.spc",
      size: MAX_NATIVE_CHART_BYTES + 1,
      arrayBuffer: nativeBytes,
    } as unknown as File)).rejects.toThrow(/16 MiB/);
    expect(portableText).not.toHaveBeenCalled();
    expect(nativeBytes).not.toHaveBeenCalled();
  });

  it("does not turn an autosave cleanup storage error into a save error", () => {
    vi.stubGlobal("localStorage", {
      removeItem: () => { throw new Error("storage unavailable"); },
    });
    expect(() => clearAutosave()).not.toThrow();
  });
});
