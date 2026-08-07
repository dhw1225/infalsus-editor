import { describe, expect, it } from "vitest";
import {
  isSupportedJacketFileName,
  isValidWindowsProjectFolderName,
  suggestProjectFolderName,
} from "../src/persistence/projectPersistence";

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
