import {
  parseDesktopProjectSource,
  parsePortableProject as parsePortableProjectSource,
  serializeNativeProject,
  serializePortableProject,
  type Difficulty,
  type ProjectBundleV1,
} from "../core";

const AUTOSAVE_KEY = "infalsus-editor.autosave.v2";
export const MAX_NATIVE_CHART_BYTES = 16 * 1024 * 1024;
export const MAX_PORTABLE_PROJECT_BYTES = 64 * 1024 * 1024;

interface DesktopSavePayload {
  projectDir: string;
  manifestJson: string;
  charts: Array<{ relativePath: string; text: string }>;
  assets: Array<{ sourcePath: string; relativePath: string; allowOverwrite: boolean }>;
}

export type ProjectAssetKind = "audio" | "jacket";

export interface ProjectAssetSaveSource {
  sourcePath: string;
  allowOverwrite?: boolean;
}

export type ProjectAssetSaveSources = Partial<Record<ProjectAssetKind, ProjectAssetSaveSource>>;

export interface ProjectSaveResult {
  path?: string;
  warnings: string[];
}

export interface NativeChartSource {
  text: string;
  fileName: string;
  sourcePath?: string;
}

export interface DesktopProjectResult {
  bundle: ProjectBundleV1;
  path: string;
  warnings: string[];
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function serializedSavePayload(
  bundle: ProjectBundleV1,
  projectDir: string,
  assetSources: ProjectAssetSaveSources = {},
): { payload: DesktopSavePayload; warnings: string[] } {
  const serialized = serializeNativeProject(bundle);
  const assets = (["audio", "jacket"] as const).flatMap((kind) => {
    const relativePath = serialized.manifest.assets[kind];
    const source = assetSources[kind];
    return relativePath && source
      ? [{ sourcePath: source.sourcePath, relativePath, allowOverwrite: source.allowOverwrite ?? false }]
      : [];
  });
  return {
    payload: {
      projectDir,
      manifestJson: `${JSON.stringify(serialized.manifest, null, 2)}\n`,
      charts: serialized.charts.map((chart) => ({
        relativePath: chart.relativePath,
        text: chart.text,
      })),
      assets,
    },
    warnings: serialized.warnings,
  };
}

export async function saveProject(
  bundle: ProjectBundleV1,
  existingPath?: string,
  assetSources: ProjectAssetSaveSources = {},
): Promise<ProjectSaveResult | undefined> {
  const serialized = serializeNativeProject(bundle);
  if (isTauriRuntime()) {
    const [{ invoke }, { open }] = await Promise.all([
      import("@tauri-apps/api/core"),
      import("@tauri-apps/plugin-dialog"),
    ]);
    const projectDir = existingPath ?? await open({ directory: true, multiple: false, title: "选择工程文件夹" });
    if (!projectDir || Array.isArray(projectDir)) return undefined;
    const { payload } = serializedSavePayload(bundle, projectDir, assetSources);
    const response = await invoke<{ warnings?: string[] }>("save_project", { payload });
    return { path: projectDir, warnings: [...serialized.warnings, ...(response.warnings ?? [])] };
  }

  const portable = serializePortableProject(bundle);
  const url = URL.createObjectURL(new Blob([portable.text], { type: "application/json" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${safeFileName(serialized.manifest.metadata.title)}.ifproj.json`;
  anchor.click();
  URL.revokeObjectURL(url);
  return { path: existingPath, warnings: portable.warnings };
}

export async function createDesktopProject(
  bundle: ProjectBundleV1,
  folderName: string,
): Promise<ProjectSaveResult | undefined> {
  if (!isTauriRuntime()) return undefined;
  const serialized = serializeNativeProject(bundle);
  const [{ invoke }, { open }] = await Promise.all([
    import("@tauri-apps/api/core"),
    import("@tauri-apps/plugin-dialog"),
  ]);
  const parentDir = await open({ directory: true, multiple: false, title: "选择工程父目录" });
  if (!parentDir || Array.isArray(parentDir)) return undefined;
  const response = await invoke<{ projectDir: string; warnings?: string[] }>("create_project", {
    payload: {
      parentDir,
      folderName,
      manifestJson: `${JSON.stringify(serialized.manifest, null, 2)}\n`,
      charts: serialized.charts.map((chart) => ({
        relativePath: chart.relativePath,
        text: chart.text,
      })),
    },
  });
  return {
    path: response.projectDir,
    warnings: [...serialized.warnings, ...(response.warnings ?? [])],
  };
}

export interface DesktopCreatorAsset {
  file: File;
  sourcePath: string;
}

function fileNameFromPath(path: string): string {
  return path.split(/[\\/]/).at(-1) || "audio";
}

function mediaTypeForFileName(name: string): string {
  const extension = name.split(".").at(-1)?.toLowerCase();
  if (extension === "png") return "image/png";
  if (extension === "jpg" || extension === "jpeg") return "image/jpeg";
  if (extension === "webp") return "image/webp";
  return "application/octet-stream";
}

function responseAsFile(data: ArrayBuffer | Uint8Array, name: string): File {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const owned = new Uint8Array(new ArrayBuffer(bytes.byteLength));
  owned.set(bytes);
  return new File([owned.buffer], name, { type: mediaTypeForFileName(name) });
}

export async function openDesktopAsset(kind: ProjectAssetKind): Promise<DesktopCreatorAsset | undefined> {
  if (!isTauriRuntime()) return undefined;
  const [{ invoke }, { open }] = await Promise.all([
    import("@tauri-apps/api/core"),
    import("@tauri-apps/plugin-dialog"),
  ]);
  const path = await open({
    directory: false,
    multiple: false,
    title: kind === "audio" ? "导入创作者音频" : "导入曲绘",
    filters: kind === "audio"
      ? [{ name: "Audio", extensions: ["wav", "mp3", "ogg", "flac", "m4a", "aac", "opus"] }]
      : [{ name: "Jacket", extensions: ["png", "jpg", "jpeg", "webp"] }],
  });
  if (!path || Array.isArray(path)) return undefined;
  const data = await invoke<ArrayBuffer | Uint8Array>("read_creator_asset", { path });
  return { file: responseAsFile(data, fileNameFromPath(path)), sourcePath: path };
}

export const openDesktopAudio = () => openDesktopAsset("audio");
export const openDesktopJacket = () => openDesktopAsset("jacket");

export async function openDesktopNativeChart(): Promise<NativeChartSource | undefined> {
  if (!isTauriRuntime()) return undefined;
  const [{ invoke }, { open }] = await Promise.all([
    import("@tauri-apps/api/core"),
    import("@tauri-apps/plugin-dialog"),
  ]);
  const path = await open({
    directory: false,
    multiple: false,
    title: "导入原生谱面文本",
    filters: [{ name: "Native chart text", extensions: ["spc", "txt"] }],
  });
  if (!path || Array.isArray(path)) return undefined;
  const text = await invoke<string>("read_native_chart", { path });
  return { text, fileName: fileNameFromPath(path), sourcePath: path };
}

export async function readDesktopProjectAsset(
  projectDir: string,
  relativePath: string,
): Promise<DesktopCreatorAsset | undefined> {
  if (!isTauriRuntime()) return undefined;
  const { invoke } = await import("@tauri-apps/api/core");
  const data = await invoke<ArrayBuffer | Uint8Array>("read_project_asset", { projectDir, relativePath });
  const sourcePath = `${projectDir.replace(/[\\/]$/, "")}\\${relativePath.replaceAll("/", "\\")}`;
  return { file: responseAsFile(data, fileNameFromPath(relativePath)), sourcePath };
}

export const readDesktopProjectAudio = readDesktopProjectAsset;

export async function inspectDesktopProjectAsset(
  projectDir: string,
  sourcePath: string,
  relativePath: string,
): Promise<"missing" | "same" | "conflict"> {
  const { invoke } = await import("@tauri-apps/api/core");
  const result = await invoke<{ status: "missing" | "same" | "conflict" }>("inspect_project_asset", {
    projectDir,
    sourcePath,
    relativePath,
  });
  return result.status;
}

export function desktopProjectAssetPath(projectDir: string, relativePath: string): string {
  return `${projectDir.replace(/[\\/]$/, "")}\\${relativePath.replaceAll("/", "\\")}`;
}

export async function openDesktopProject(): Promise<DesktopProjectResult | undefined> {
  if (!isTauriRuntime()) return undefined;
  const [{ invoke }, { open }] = await Promise.all([
    import("@tauri-apps/api/core"),
    import("@tauri-apps/plugin-dialog"),
  ]);
  const manifestPath = await open({
    directory: false,
    multiple: false,
    title: "打开 project.ifproj.json",
    filters: [{ name: "In Falsus project", extensions: ["json"] }],
  });
  if (!manifestPath || Array.isArray(manifestPath)) return undefined;
  const raw = await invoke<unknown>("load_project", { manifestPath });
  const parsed = parseDesktopProjectSource(raw);
  const projectDir = (raw as { projectDir?: unknown }).projectDir;
  if (typeof projectDir !== "string") throw new Error("Desktop project response has no project directory");
  return { bundle: parsed.bundle, path: projectDir, warnings: parsed.warnings };
}

const WINDOWS_RESERVED_NAMES = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;

export function isValidWindowsProjectFolderName(value: string): boolean {
  return value.length > 0
    && value.trim().length > 0
    && !/[\u0000-\u001f<>:"/\\|?*]/.test(value)
    && !/[ .]$/.test(value)
    && value !== "."
    && value !== ".."
    && !WINDOWS_RESERVED_NAMES.test(value);
}

export function suggestProjectFolderName(projectName: string): string {
  let suggestion = projectName.replace(/[\u0000-\u001f<>:"/\\|?*]+/g, "-").replace(/[ .]+$/g, "");
  if (!suggestion.trim()) suggestion = "Untitled Project";
  if (WINDOWS_RESERVED_NAMES.test(suggestion)) suggestion = `_${suggestion}`;
  return suggestion;
}

export function isSupportedJacketFileName(fileName: string): boolean {
  return /\.(?:png|jpe?g|webp)$/i.test(fileName);
}

export async function validateJacketFile(file: File): Promise<void> {
  if (!isSupportedJacketFileName(file.name)) {
    throw new Error("曲绘仅支持 PNG、JPEG 或 WebP 图片");
  }
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file);
      bitmap.close();
      return;
    } catch {
      throw new Error("曲绘文件损坏或不是有效的 PNG、JPEG、WebP 图片");
    }
  }
  const url = URL.createObjectURL(file);
  try {
    await new Promise<void>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("invalid image"));
      image.src = url;
    });
  } catch {
    throw new Error("曲绘文件损坏或不是有效的 PNG、JPEG、WebP 图片");
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function parsePortableProject(file: File): Promise<ProjectBundleV1> {
  return (await parsePortableProjectWithWarnings(file)).bundle;
}

export async function parsePortableProjectWithWarnings(file: File) {
  if (file.size > MAX_PORTABLE_PROJECT_BYTES) {
    throw new Error("便携工程文件超过 64 MiB 限制");
  }
  return parsePortableProjectSource(JSON.parse(await file.text()));
}

export async function readNativeChartFile(file: File): Promise<NativeChartSource> {
  if (!/\.(?:spc|txt)$/i.test(file.name)) {
    throw new Error("Only .spc/.txt native chart text is supported; hashed sam containers are unsupported");
  }
  if (file.size > MAX_NATIVE_CHART_BYTES) {
    throw new Error("原生谱面文件超过 16 MiB 限制");
  }
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    return { text: decoder.decode(await file.arrayBuffer()), fileName: file.name };
  } catch {
    throw new Error("Native chart must be UTF-8 text; hashed sam containers are unsupported");
  }
}

export function writeAutosave(bundle: ProjectBundleV1): void {
  try {
    localStorage.setItem(AUTOSAVE_KEY, serializePortableProject(bundle).text);
  } catch {
    // Storage can be unavailable in privacy modes; explicit saving still works.
  }
}

export function readAutosave(): ProjectBundleV1 | undefined {
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    return raw ? parsePortableProjectSource(JSON.parse(raw)).bundle : undefined;
  } catch {
    return undefined;
  }
}

export function clearAutosave(): void {
  try {
    localStorage.removeItem(AUTOSAVE_KEY);
  } catch {
    // A completed disk save must not be reported as failed just because storage is unavailable.
  }
}

function safeFileName(value: string): string {
  return value.trim().replace(/[<>:"/\\|?*]+/g, "-") || "untitled";
}
