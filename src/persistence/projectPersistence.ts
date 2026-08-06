import { parseProjectBundle, stringifyProjectBundle, type ProjectBundleV1 } from "../core";

const AUTOSAVE_KEY = "infalsus-editor.autosave.v1";

interface DesktopSavePayload {
  projectDir: string;
  manifestJson: string;
  charts: Array<{ relativePath: string; json: string }>;
  assets: Array<{ sourcePath: string; relativePath: string }>;
}

export interface ProjectSaveResult {
  path?: string;
  warnings: string[];
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function savePayload(bundle: ProjectBundleV1, projectDir: string, audioSourcePath?: string): DesktopSavePayload {
  const audio = bundle.manifest.assets.audio;
  return {
    projectDir,
    manifestJson: `${JSON.stringify(bundle.manifest, null, 2)}\n`,
    charts: bundle.manifest.charts.map((reference) => {
      const chart = bundle.charts[reference.difficulty];
      if (!chart) throw new Error(`工程缺少 ${reference.difficulty} 谱面`);
      return {
        relativePath: reference.chartFile,
        json: `${JSON.stringify(chart, null, 2)}\n`,
      };
    }),
    assets: audio && audioSourcePath
      ? [{ sourcePath: audioSourcePath, relativePath: audio }]
      : [],
  };
}

export async function saveProject(
  bundle: ProjectBundleV1,
  existingPath?: string,
  audioSourcePath?: string,
): Promise<ProjectSaveResult | undefined> {
  if (isTauriRuntime()) {
    const [{ invoke }, { open }] = await Promise.all([
      import("@tauri-apps/api/core"),
      import("@tauri-apps/plugin-dialog"),
    ]);
    const projectDir = existingPath ?? await open({ directory: true, multiple: false, title: "选择工程文件夹" });
    if (!projectDir || Array.isArray(projectDir)) return undefined;
    const response = await invoke<{ warnings?: string[] }>("save_project", {
      payload: savePayload(bundle, projectDir, audioSourcePath),
    });
    return { path: projectDir, warnings: response.warnings ?? [] };
  }

  const blob = new Blob([stringifyProjectBundle(bundle)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${safeFileName(bundle.manifest.metadata.title)}.ifproj.json`;
  anchor.click();
  URL.revokeObjectURL(url);
  return { path: existingPath, warnings: [] };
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

export async function openDesktopProject(): Promise<{ bundle: ProjectBundleV1; path: string } | undefined> {
  if (!isTauriRuntime()) return undefined;
  const [{ invoke }, { open }] = await Promise.all([
    import("@tauri-apps/api/core"),
    import("@tauri-apps/plugin-dialog"),
  ]);
  const projectDir = await open({ directory: true, multiple: false, title: "打开工程文件夹" });
  if (!projectDir || Array.isArray(projectDir)) return undefined;
  const raw = await invoke<unknown>("load_project", { projectDir });
  return { bundle: parseProjectBundle(raw), path: projectDir };
}

export async function parsePortableProject(file: File): Promise<ProjectBundleV1> {
  return parseProjectBundle(JSON.parse(await file.text()));
}

export function writeAutosave(bundle: ProjectBundleV1): void {
  try {
    localStorage.setItem(AUTOSAVE_KEY, stringifyProjectBundle(bundle));
  } catch {
    // Storage can be unavailable in privacy modes; explicit saving still works.
  }
}

export function readAutosave(): ProjectBundleV1 | undefined {
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    return raw ? parseProjectBundle(JSON.parse(raw)) : undefined;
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
