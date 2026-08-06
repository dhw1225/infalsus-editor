import {
  parseDesktopProjectSource,
  parsePortableProject as parsePortableProjectSource,
  serializeNativeProject,
  serializePortableProject,
  type Difficulty,
  type ProjectBundleV1,
} from "../core";

const AUTOSAVE_KEY = "infalsus-editor.autosave.v2";

interface DesktopSavePayload {
  projectDir: string;
  manifestJson: string;
  charts: Array<{ relativePath: string; text: string }>;
  assets: Array<{ sourcePath: string; relativePath: string }>;
}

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
  audioSourcePath?: string,
): { payload: DesktopSavePayload; warnings: string[] } {
  const serialized = serializeNativeProject(bundle);
  const audio = serialized.manifest.assets.audio;
  return {
    payload: {
      projectDir,
      manifestJson: `${JSON.stringify(serialized.manifest, null, 2)}\n`,
      charts: serialized.charts.map((chart) => ({
        relativePath: chart.relativePath,
        text: chart.text,
      })),
      assets: audio && audioSourcePath
        ? [{ sourcePath: audioSourcePath, relativePath: audio }]
        : [],
    },
    warnings: serialized.warnings,
  };
}

export async function saveProject(
  bundle: ProjectBundleV1,
  existingPath?: string,
  audioSourcePath?: string,
): Promise<ProjectSaveResult | undefined> {
  const serialized = serializeNativeProject(bundle);
  if (isTauriRuntime()) {
    const [{ invoke }, { open }] = await Promise.all([
      import("@tauri-apps/api/core"),
      import("@tauri-apps/plugin-dialog"),
    ]);
    const projectDir = existingPath ?? await open({ directory: true, multiple: false, title: "选择工程文件夹" });
    if (!projectDir || Array.isArray(projectDir)) return undefined;
    const { payload } = serializedSavePayload(bundle, projectDir, audioSourcePath);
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

export interface DesktopAudioAsset {
  file: File;
  sourcePath: string;
}

function fileNameFromPath(path: string): string {
  return path.split(/[\\/]/).at(-1) || "audio";
}

function responseAsFile(data: ArrayBuffer | Uint8Array, name: string): File {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const owned = new Uint8Array(new ArrayBuffer(bytes.byteLength));
  owned.set(bytes);
  return new File([owned.buffer], name);
}

export async function openDesktopAudio(): Promise<DesktopAudioAsset | undefined> {
  if (!isTauriRuntime()) return undefined;
  const [{ invoke }, { open }] = await Promise.all([
    import("@tauri-apps/api/core"),
    import("@tauri-apps/plugin-dialog"),
  ]);
  const path = await open({
    directory: false,
    multiple: false,
    title: "导入创作者音频",
    filters: [{ name: "Audio", extensions: ["wav", "mp3", "ogg", "flac", "m4a", "aac", "opus"] }],
  });
  if (!path || Array.isArray(path)) return undefined;
  const data = await invoke<ArrayBuffer | Uint8Array>("read_creator_asset", { path });
  return { file: responseAsFile(data, fileNameFromPath(path)), sourcePath: path };
}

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

export async function readDesktopProjectAudio(
  projectDir: string,
  relativePath: string,
): Promise<DesktopAudioAsset | undefined> {
  if (!isTauriRuntime()) return undefined;
  const { invoke } = await import("@tauri-apps/api/core");
  const data = await invoke<ArrayBuffer | Uint8Array>("read_project_asset", { projectDir, relativePath });
  const sourcePath = `${projectDir.replace(/[\\/]$/, "")}\\${relativePath.replaceAll("/", "\\")}`;
  return { file: responseAsFile(data, fileNameFromPath(relativePath)), sourcePath };
}

export async function openDesktopProject(): Promise<DesktopProjectResult | undefined> {
  if (!isTauriRuntime()) return undefined;
  const [{ invoke }, { open }] = await Promise.all([
    import("@tauri-apps/api/core"),
    import("@tauri-apps/plugin-dialog"),
  ]);
  const projectDir = await open({ directory: true, multiple: false, title: "打开工程文件夹" });
  if (!projectDir || Array.isArray(projectDir)) return undefined;
  const raw = await invoke<unknown>("load_project", { projectDir });
  const parsed = parseDesktopProjectSource(raw);
  return { bundle: parsed.bundle, path: projectDir, warnings: parsed.warnings };
}

export async function parsePortableProject(file: File): Promise<ProjectBundleV1> {
  return (await parsePortableProjectWithWarnings(file)).bundle;
}

export async function parsePortableProjectWithWarnings(file: File) {
  return parsePortableProjectSource(JSON.parse(await file.text()));
}

export async function readNativeChartFile(file: File): Promise<NativeChartSource> {
  if (!/\.(?:spc|txt)$/i.test(file.name)) {
    throw new Error("Only .spc/.txt native chart text is supported; hashed sam containers are unsupported");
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
  localStorage.removeItem(AUTOSAVE_KEY);
}

function safeFileName(value: string): string {
  return value.trim().replace(/[<>:"/\\|?*]+/g, "-") || "untitled";
}
