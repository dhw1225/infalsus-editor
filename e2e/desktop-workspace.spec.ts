import { expect, test, type Page } from "@playwright/test";
import { createDemoProject, serializePortableProject } from "../src/core";
import { silentWav } from "./helpers/project-fixtures";
import { waitForSceneReady } from "./helpers/scene-ready";

interface ProjectPayload {
  folderName?: string;
  projectDir?: string;
  manifestJson: string;
  charts: { relativePath: string; text: string }[];
  assets?: Array<{ sourcePath: string; relativePath: string; allowOverwrite: boolean }>;
}

interface Invocation {
  options?: { title: string };
  kind?: string;
  contents?: string;
  payload?: ProjectPayload;
  manifestPath?: string;
}

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

test("keeps desktop recovery and unsaved changes under explicit control across F9", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const saved = serializePortableProject(createDemoProject()).text;
  const writes: string[] = [];
  const unexpected: string[] = [];
  await page.exposeFunction("studioInvoke", (command: string, args: Invocation) => {
    if (command === "read_app_data") return args.kind === "autosave" ? saved : null;
    if (command === "write_app_data") {
      if (args.kind === "autosave") writes.push(args.contents!);
      return;
    }
    if (command === "plugin:dialog|open" && args.options?.title === "导入原生谱面文本") return "C:\\Charts\\Other.spc";
    if (command === "read_native_chart") return "chart(150,4)\ntap(1200,1,2)";
    unexpected.push(command);
    throw new Error("Unexpected desktop command " + command);
  });
  await page.addInitScript(() => {
    Object.assign(window, {
      __TAURI_INTERNALS__: { invoke: Reflect.get(window, "studioInvoke") },
      // As on Windows, a Promise here is truthy even when permission fails.
      confirm: async () => { throw new Error("dialog|confirm not allowed by ACL"); },
    });
  });
  await page.goto("/");
  const recovery = page.getByRole("alertdialog", { name: "恢复未保存的工程" });
  const viewport = page.getByTestId("perspective-editor");
  await expect(recovery).toContainText("Prototype Signal");
  await expect(button(page, "暂不载入")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(recovery).not.toBeVisible();
  await expect(button(page, "新建工程")).toBeVisible();
  await expect(viewport).toHaveCount(0);
  expect(writes).toEqual([]);
  await page.reload();
  await button(page, "载入恢复数据").click();
  await waitForSceneReady(viewport);
  await expect(page.getByText("未保存", { exact: true })).toBeVisible();
  await button(page, "试玩").click();
  await expect(page.locator(".pt-shell")).toHaveAttribute("data-phase", "setup");
  await button(page, "返回编辑器").click();
  await waitForSceneReady(viewport);
  const ask = page.getByRole("alertdialog");
  await button(page, "工程菜单").click();
  await button(page, "新建").click();
  await expect(ask).toContainText("未保存");
  await expect(button(page, "取消")).toBeFocused();
  for (const key of ["Control+s", "F9", "Control+z", "Delete"]) await page.keyboard.press(key);
  await expect(ask).toBeVisible();
  await expect(page.locator(".pt-shell")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(ask).toHaveCount(0);
  await button(page, "工程菜单").click();
  await page.getByRole("button", { name: /导入原生谱面/ }).click();
  await expect(ask).toContainText("未保存");
  await button(page, "取消").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".project-title")).toHaveText("Prototype Signal");
  await expect(page.getByText("未保存", { exact: true })).toBeVisible();
  await expect(button(page, "撤销")).toBeDisabled();
  await expect.poll(() => writes.length).toBe(1);
  expect(JSON.parse(writes[0]).charts).toEqual(JSON.parse(saved).charts);
  await button(page, "＋ 添加难度").click();
  await button(page, "添加难度").click();
  await expect(page.getByRole("tab")).toHaveCount(2);
  await button(page, "移除当前").click();
  await expect(ask).toContainText("移除当前难度");
  await button(page, "取消").click();
  await expect(page.getByRole("tab")).toHaveCount(2);
  await button(page, "移除当前").click();
  await button(page, "移除难度").click();
  await expect(page.getByRole("tab")).toHaveCount(1);
  expect(unexpected).toEqual([]);
  expect(errors).toEqual([]);
});

test("cancels pending F9 on a desktop asset conflict and needs a separate explicit replacement", async ({ page }) => {
  const saves: ProjectPayload[] = [];
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const pending = Promise.withResolvers<void>();
  const reading = Promise.withResolvers<void>();
  await page.exposeFunction("studioInvoke", async (command: string, args: Invocation) => {
    switch (command) {
      case "read_app_data": return null;
      case "remove_app_data": case "write_app_data": return;
      case "plugin:dialog|open": return args.options?.title === "选择工程父目录" ? "C:\\Charts" : "C:\\New\\Song.wav";
      case "create_project": return { projectDir: "C:\\Charts\\Test" };
      case "read_creator_asset": return Array.from(silentWav(.5));
      case "inspect_project_asset":
        reading.resolve();
        await pending.promise;
        return { status: "conflict" };
      case "save_project":
        saves.push(args.payload!);
        return {};
      default: throw new Error("Unexpected desktop command " + command);
    }
  });
  await page.addInitScript(() => {
    Object.assign(window, { __TAURI_INTERNALS__: { invoke: Reflect.get(window, "studioInvoke") } });
  });
  await page.goto("/");
  await button(page, "新建工程").click();
  await page.getByRole("dialog").getByLabel("工程名").fill("Test");
  await button(page, "创建工程").click();
  await waitForSceneReady(page.getByTestId("perspective-editor"));
  await button(page, "导入音频").click();
  await reading.promise;
  await page.keyboard.press("F9");
  await expect(page.locator(".statusbar")).toContainText("等待工程资源");
  pending.resolve();
  await expect(page.getByRole("alertdialog", { name: "替换同名资源" })).toContainText("Song.wav");
  await page.keyboard.press("Escape");
  await expect(page.locator(".statusbar")).toContainText("已取消资源替换");
  await expect(page.locator(".pt-shell")).toHaveCount(0);
  expect(saves).toHaveLength(0);
  await button(page, "导入音频").click();
  await expect(button(page, "取消")).toBeFocused();
  expect(saves).toHaveLength(0);
  await button(page, "替换文件").click();
  await expect(button(page, "Song.wav")).toBeVisible();
  await expect.poll(() => saves.length).toBe(1);
  expect(saves[0].assets).toEqual([{ sourcePath: "C:\\New\\Song.wav", relativePath: "Song.wav", allowOverwrite: true }]);
  await button(page, "试玩").click();
  await expect(page.locator(".pt-shell")).toHaveAttribute("data-phase", "setup");
  await button(page, "返回编辑器").click();
  await expect(button(page, "Song.wav")).toBeVisible();
  expect(saves).toHaveLength(1);
  expect(errors).toEqual([]);
});

// Exercise the desktop UI and the real TS serialization path without opening
// native file pickers or touching any projects or application data on disk.
test("keeps desktop project commands and device preferences separate through save and reopen", async ({ page }) => {
  const projectDir = "C:\\Charts\\Take 2";
  const manifestPath = `${projectDir}\\project.ifproj.json`;
  const dialogs: string[] = [];
  let project: ProjectPayload | undefined;
  let saveCount = 0;
  let opened: string | undefined;
  let settings = JSON.stringify({
    schemaVersion: 1, hitSoundVolume: 0.37, metronomeVolume: 0.56,
    layout: { inspectorWidth: 368, timelineHeight: 180 },
  });
  await page.exposeFunction("studioInvoke", (command: string, args: Invocation) => {
    switch (command) {
      case "read_app_data": return args.kind === "preferences" ? settings : null;
      case "write_app_data":
        if (args.kind === "preferences") settings = args.contents!;
        return;
      case "remove_app_data": return;
      case "plugin:dialog|open": {
        const title = args.options!.title;
        dialogs.push(title);
        if (title === "选择工程父目录") return "C:\\Charts";
        if (title === "打开 project.ifproj.json") return manifestPath;
        if (title === "导入原生谱面文本") return "C:\\Charts\\Take.spc";
        return null;
      }
      case "read_native_chart": return "chart(150,4)\ntap(1200,1,2)";
      case "create_project":
        if (args.payload!.folderName === "Take") throw new Error("PROJECT_FOLDER_EXISTS: Take");
        project = args.payload;
        return { projectDir };
      case "save_project":
        saveCount += 1;
        project = args.payload;
        return {};
      case "load_project": {
        opened = args.manifestPath;
        const manifest = JSON.parse(project!.manifestJson);
        // Exercise the missing-resource state after opening a moved project.
        manifest.assets = { audio: "Lead.wav", jacket: "Cover.jpg" };
        return {
          projectDir, manifestJson: JSON.stringify(manifest),
          charts: [{ difficulty: "forbidden", text: project!.charts[0].text }],
        };
      }
      case "read_project_asset": throw new Error("Missing test asset");
      default: throw new Error(`Unexpected desktop command ${command}`);
    }
  });
  await page.addInitScript(() => {
    Object.assign(window, { __TAURI_INTERNALS__: { invoke: Reflect.get(window, "studioInvoke") } });
  });

  await page.goto("/");
  await expect(page.getByText(/桌面版 · v/)).toBeVisible();
  await expect(button(page, "打开工程 JSON")).toBeVisible();
  await button(page, "新建工程").click();
  await expect(page.getByRole("dialog")).toContainText("下一步选择保存位置。");
  const title = page.getByRole("textbox", { name: "工程名", exact: true });
  const folder = page.getByRole("textbox", { name: "文件夹名", exact: true });
  await expect(folder).toHaveValue("");
  await title.fill("Studio / Take");
  await expect(folder).toHaveValue("Studio - Take");
  await folder.fill("Custom");
  await title.fill("New title");
  await expect(folder).toHaveValue("Custom");
  await folder.fill("CON");
  await button(page, "创建工程").click();
  await expect(page.getByRole("alert")).toContainText("Windows 文件夹名");
  expect(dialogs).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(button(page, "新建工程")).toBeFocused();
  await button(page, "导入原生谱面").click();
  const dialog = page.getByRole("dialog");
  await expect(title).toHaveValue("Take");
  await expect(folder).toHaveValue("Take");
  await dialog.getByRole("combobox").selectOption("forbidden");
  await button(page, "导入并创建工程").click();
  await expect(page.getByRole("alertdialog")).toContainText("同名文件夹");
  expect(dialogs).toEqual(["导入原生谱面文本", "选择工程父目录"]);
  await button(page, "知道了").click();
  await folder.fill("Take 2");
  await button(page, "导入并创建工程").click();
  const viewport = page.getByTestId("perspective-editor");
  await waitForSceneReady(viewport);
  expect(project?.folderName).toBe("Take 2");
  await expect(page.locator(".project-title")).toHaveText("Take");
  await expect(page.locator(".statusbar")).toContainText("音符 1");
  await expect(page.locator(".workspace-inspector-panel")).toHaveCSS("width", "368px");
  await expect(page.locator(".timeline-dock")).toHaveCSS("height", "180px");
  await button(page, "折叠时间轴").click();
  await page.getByRole("separator", { name: "检查器宽度" }).press("ArrowLeft");
  await expect.poll(() => JSON.parse(settings)).toMatchObject({
    hitSoundVolume: 0.37, metronomeVolume: 0.56,
    layout: { inspectorWidth: 376, timelineHeight: 180, timelineCollapsed: true },
  });
  await expect(button(page, "撤销")).toBeDisabled();
  await expect(page.getByText("已保存", { exact: true })).toBeVisible();
  await page.getByLabel("曲名", { exact: true }).fill("Reopened session");
  await page.keyboard.press("Enter");
  await expect(page.getByText("未保存", { exact: true })).toBeVisible();
  const baseBpm = page.getByLabel("基础 BPM", { exact: true });
  await baseBpm.fill("0");
  await baseBpm.press("Control+s");
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await button(page, "知道了").click();
  await expect(baseBpm).toHaveValue("150");
  expect(saveCount).toBe(0);
  const artist = page.getByLabel("艺术家", { exact: true });
  await artist.fill("Studio Artist");
  await page.keyboard.press("Control+s");
  await expect(page.getByText("已保存", { exact: true })).toBeVisible();
  await expect(artist).toBeFocused();
  expect(saveCount).toBe(1);
  expect(project?.projectDir).toBe(projectDir);
  expect(project?.manifestJson).not.toContain("layout");
  expect(project?.manifestJson).toContain("Studio Artist");
  expect(project?.charts[0].text).toContain("tap(1200,1,2)");

  await button(page, "工程菜单").click();
  await button(page, "打开工程 JSON").click();
  await expect(page.locator(".project-title")).toHaveText("Reopened session");
  await expect(artist).toHaveValue("Studio Artist");
  await expect(button(page, "重新选择音频：Lead.wav")).toBeVisible();
  await expect(button(page, "重新选择曲绘：Cover.jpg")).toBeVisible();
  expect(opened).toBe(manifestPath);
  await expect(button(page, "展开时间轴")).toBeVisible();
  await expect(button(page, "撤销")).toBeDisabled();
  await expect(page.locator(".statusbar")).toContainText("音符 1");
  await page.setViewportSize({ width: 960, height: 640 });
  await button(page, "重新选择音频：Lead.wav").click();
  await button(page, "重新选择曲绘：Cover.jpg").click();
  await expect.poll(() => dialogs.slice(-2)).toEqual(["导入创作者音频", "导入曲绘"]);
  await expect(page.getByText("已保存", { exact: true })).toBeVisible();
});
