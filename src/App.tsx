import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  chartHitSoundEvents,
  createEmptyProject,
  createProjectFromNativeChart,
  DIFFICULTIES,
  formatBeatPosition,
  parseNativeChart,
  titleFromNativeFileName,
  TimingMap,
  type ChartV1,
  type Difficulty,
} from "./core";
import { audioTransport } from "./audio/AudioTransport";
import { EMPTY_WAVEFORM, type WaveformData } from "./audio/waveform";
import { Inspector } from "./components/Inspector";
import { PerspectiveEditor } from "./components/PerspectiveEditor";
import { AlertDialog, DifficultyDialog, WelcomeScreen } from "./components/ProjectStart";
import { TimelineScrubber } from "./components/TimelineScrubber";
import { Toolbar } from "./components/Toolbar";
import { ToolPalette } from "./components/ToolPalette";
import {
  clearAutosave,
  createDesktopProject,
  desktopProjectAssetPath,
  inspectDesktopProjectAsset,
  isTauriRuntime,
  openDesktopProject,
  openDesktopAudio,
  openDesktopJacket,
  openDesktopNativeChart,
  parsePortableProjectWithWarnings,
  readNativeChartFile,
  readDesktopProjectAudio,
  readDesktopProjectAsset,
  readAutosave,
  saveProject,
  suggestProjectFolderName,
  type NativeChartSource,
  type ProjectAssetKind,
  type ProjectAssetSaveSources,
  validateJacketFile,
  writeAutosave,
} from "./persistence/projectPersistence";
import { activeChart, useEditorStore } from "./store/editorStore";
import {
  playbackPositionUs,
  setPlaybackPositionUs,
  usePlaybackPositionStore,
} from "./store/playbackPositionStore";
import { ProfileBoundary } from "./performance/performanceProbe";

interface AudioUiState {
  name?: string;
  durationUs: number;
  waveform: WaveformData;
  transientTimesUs: Float64Array;
  sourcePath?: string;
  allowOverwrite?: boolean;
  missing?: boolean;
}

interface JacketUiState {
  name?: string;
  sourcePath?: string;
  allowOverwrite?: boolean;
  missing?: boolean;
}

function BeatStatus({ timing }: { timing: TimingMap }) {
  const currentTimeUs = usePlaybackPositionStore((state) => state.currentTimeUs);
  return <span>Beat {formatBeatPosition(timing, currentTimeUs)}</span>;
}

function StatusMessage() {
  const statusMessage = useEditorStore((state) => state.statusMessage);
  return <span>{statusMessage}</span>;
}

export default function App() {
  const store = useEditorStore(useShallow((state) => ({
    activeDifficulty: state.activeDifficulty,
    addDifficulty: state.addDifficulty,
    alert: state.alert,
    bundle: state.bundle,
    copySelected: state.copySelected,
    createImportedProject: state.createImportedProject,
    createProject: state.createProject,
    cutSelected: state.cutSelected,
    deleteSelected: state.deleteSelected,
    dirty: state.dirty,
    dismissAlert: state.dismissAlert,
    hitSoundVolume: state.hitSoundVolume,
    metronomeEnabled: state.metronomeEnabled,
    metronomeVolume: state.metronomeVolume,
    loadProject: state.loadProject,
    loopEnabled: state.loopEnabled,
    loopRange: state.loopRange,
    markSaved: state.markSaved,
    mirrorSelected: state.mirrorSelected,
    noteEditGesture: state.noteEditGesture,
    pasteClipboard: state.pasteClipboard,
    playbackRate: state.playbackRate,
    playing: state.playing,
    projectPath: state.projectPath,
    redo: state.redo,
    removeDifficulty: state.removeDifficulty,
    setLoopRange: state.setLoopRange,
    setPlaying: state.setPlaying,
    setStatusMessage: state.setStatusMessage,
    setTool: state.setTool,
    showAlert: state.showAlert,
    timelineCollapsed: state.timelineCollapsed,
    timingToolsExpanded: state.timingToolsExpanded,
    undo: state.undo,
  })));
  const chart = activeChart(store);
  const [audio, setAudio] = useState<AudioUiState>({ durationUs: 0, waveform: EMPTY_WAVEFORM, transientTimesUs: new Float64Array() });
  const [jacket, setJacket] = useState<JacketUiState>({});
  const [difficultyDialog, setDifficultyDialog] = useState<"create" | "add" | "native" | undefined>();
  const [requireFolderName, setRequireFolderName] = useState(false);
  const [nativeImport, setNativeImport] = useState<{ chart: ChartV1; title: string; warnings: string[] }>();
  const restoredRef = useRef(false);
  const timing = useMemo(() => chart ? new TimingMap(chart) : undefined, [chart]);

  const seekTo = useCallback((timeUs: number) => {
    const targetUs = Math.round(timeUs);
    audioTransport.seek(targetUs);
    setPlaybackPositionUs(targetUs);
  }, [store]);

  const pauseForTimelineScrub = useCallback(() => {
    if (!store.playing) return;
    const pausedAt = audioTransport.pause();
    setPlaybackPositionUs(pausedAt);
    store.setPlaying(false);
  }, [store]);

  const loadAudio = useCallback(async (file: File, sourcePath?: string) => {
    const result = await audioTransport.load(file);
    setAudio({ ...result, sourcePath });
    store.setLoopRange(undefined);
    store.setPlaying(false);
    setPlaybackPositionUs(0);
    return result;
  }, [store]);

  const togglePlayback = useCallback(async () => {
    if (store.playing) {
      const pausedAt = audioTransport.pause();
      setPlaybackPositionUs(pausedAt);
      store.setPlaying(false);
      return;
    }
    try {
      await audioTransport.play(playbackPositionUs());
      if (audioTransport.isPlaying()) store.setPlaying(true);
    } catch (error) {
      store.setStatusMessage(`无法启动音频预览：${error instanceof Error ? error.message : String(error)}`);
    }
  }, [store]);

  const doSave = useCallback(async () => {
    if (!store.bundle) return;
    try {
      store.setStatusMessage("正在保存…");
      const assetSources: ProjectAssetSaveSources = {};
      if (audio.sourcePath) {
        assetSources.audio = { sourcePath: audio.sourcePath, allowOverwrite: audio.allowOverwrite };
      }
      if (jacket.sourcePath) {
        assetSources.jacket = { sourcePath: jacket.sourcePath, allowOverwrite: jacket.allowOverwrite };
      }
      let result;
      if (isTauriRuntime() && !store.projectPath) {
        result = await createDesktopProject(
          store.bundle,
          suggestProjectFolderName(store.bundle.manifest.metadata.title),
        );
        if (result?.path && Object.keys(assetSources).length > 0) {
          result = await saveProject(store.bundle, result.path, assetSources);
        }
      } else {
        result = await saveProject(store.bundle, store.projectPath, assetSources);
      }
      if (!result) {
        store.setStatusMessage("已取消保存");
        return;
      }
      store.markSaved(result.path);
      if (isTauriRuntime() && result.path) {
        if (audio.name && audio.sourcePath) {
          setAudio((current) => ({
            ...current,
            sourcePath: desktopProjectAssetPath(result.path!, audio.name!),
            allowOverwrite: false,
          }));
        }
        if (jacket.name && jacket.sourcePath) {
          setJacket((current) => ({
            ...current,
            sourcePath: desktopProjectAssetPath(result.path!, jacket.name!),
            allowOverwrite: false,
          }));
        }
      }
      clearAutosave();
      if (result.warnings.length > 0) {
        store.setStatusMessage(`工程已保存；${result.warnings.join("；")}`);
      }
    } catch (error) {
      store.setStatusMessage(`保存失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }, [audio, jacket, store]);

  const doOpen = useCallback(async () => {
    try {
      const result = await openDesktopProject();
      if (result) {
        audioTransport.unload();
        setAudio({ durationUs: 0, waveform: EMPTY_WAVEFORM, transientTimesUs: new Float64Array() });
        setJacket({});
        store.loadProject(result.bundle, result.path);
        const messages = [...result.warnings];
        const audioPath = result.bundle.manifest.assets.audio;
        if (audioPath) {
          try {
            const asset = await readDesktopProjectAudio(result.path, audioPath);
            if (asset) await loadAudio(asset.file, asset.sourcePath);
          } catch {
            setAudio({ name: audioPath, durationUs: 0, waveform: EMPTY_WAVEFORM, transientTimesUs: new Float64Array(), missing: true });
            messages.push(`找不到或无法读取音频 ${audioPath}，请重新选择`);
          }
        }
        const jacketPath = result.bundle.manifest.assets.jacket;
        if (jacketPath) {
          try {
            const asset = await readDesktopProjectAsset(result.path, jacketPath);
            if (!asset) throw new Error("Missing jacket");
            await validateJacketFile(asset.file);
            setJacket({ name: jacketPath, sourcePath: asset.sourcePath });
          } catch {
            setJacket({ name: jacketPath, missing: true });
            messages.push(`找不到或无法读取曲绘 ${jacketPath}，请重新选择`);
          }
        }
        store.setStatusMessage(messages.length > 0
          ? `工程已打开；${messages.join("；")}`
          : "工程已打开");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      store.setStatusMessage(`打开失败：${message}`);
      store.showAlert("无法打开工程", message);
    }
  }, [loadAudio, store]);

  const importProjectAsset = useCallback(async (
    kind: ProjectAssetKind,
    file: File,
    sourcePath?: string,
  ) => {
    const state = useEditorStore.getState();
    if (!state.bundle) return;
    const relativePath = file.name.replace(/[\\/]/g, "-");
    let allowOverwrite = false;
    try {
      if (kind === "jacket") await validateJacketFile(file);
      if (isTauriRuntime() && state.projectPath && sourcePath) {
        const status = await inspectDesktopProjectAsset(state.projectPath, sourcePath, relativePath);
        if (status === "conflict") {
          const accepted = window.confirm(`工程目录中已有 ${relativePath}，是否用新文件原子替换？`);
          if (!accepted) {
            state.setStatusMessage("已取消资源替换");
            return;
          }
          allowOverwrite = true;
        }
      }

      if (kind === "audio") {
        state.setStatusMessage("正在解码音频…");
        const decoded = await audioTransport.load(file);
        setAudio({ ...decoded, sourcePath, allowOverwrite });
        state.setPlaying(false);
        setPlaybackPositionUs(0);
      } else {
        setJacket({ name: relativePath, sourcePath, allowOverwrite });
      }
      state.execute(kind === "audio" ? "设置工程音频" : "设置工程曲绘", (draft) => {
        draft.manifest.assets[kind] = relativePath;
      });

      const latest = useEditorStore.getState();
      if (isTauriRuntime() && latest.bundle && latest.projectPath && sourcePath) {
        const assetSources: ProjectAssetSaveSources = {};
        const nextAudio = kind === "audio"
          ? { sourcePath, allowOverwrite }
          : audio.sourcePath ? { sourcePath: audio.sourcePath, allowOverwrite: audio.allowOverwrite } : undefined;
        const nextJacket = kind === "jacket"
          ? { sourcePath, allowOverwrite }
          : jacket.sourcePath ? { sourcePath: jacket.sourcePath, allowOverwrite: jacket.allowOverwrite } : undefined;
        if (nextAudio) assetSources.audio = nextAudio;
        if (nextJacket) assetSources.jacket = nextJacket;
        const result = await saveProject(latest.bundle, latest.projectPath, assetSources);
        if (!result) throw new Error("资源保存已取消");
        const storedPath = desktopProjectAssetPath(latest.projectPath, relativePath);
        if (kind === "audio") {
          setAudio((current) => ({ ...current, sourcePath: storedPath, allowOverwrite: false, missing: false }));
        } else {
          setJacket({ name: relativePath, sourcePath: storedPath, allowOverwrite: false, missing: false });
        }
        latest.markSaved(result.path);
        clearAutosave();
        latest.setStatusMessage(result.warnings.length > 0
          ? `资源已归档并保存；${result.warnings.join("；")}`
          : `${kind === "audio" ? "音频" : "曲绘"}已归档到工程目录并保存`);
      } else {
        state.setStatusMessage(`${kind === "audio" ? "音频" : "曲绘"}已载入；便携工程不会嵌入资源文件`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      useEditorStore.getState().setStatusMessage(`${kind === "audio" ? "音频" : "曲绘"}导入失败：${message}`);
      useEditorStore.getState().showAlert("资源导入失败", message);
    }
  }, [audio, jacket]);

  const pickDesktopAudio = useCallback(async () => {
    try {
      const asset = await openDesktopAudio();
      if (asset) await importProjectAsset("audio", asset.file, asset.sourcePath);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      store.setStatusMessage(`音频导入失败：${message}`);
      store.showAlert("资源导入失败", message);
    }
  }, [importProjectAsset, store]);

  const pickDesktopJacket = useCallback(async () => {
    try {
      const asset = await openDesktopJacket();
      if (asset) await importProjectAsset("jacket", asset.file, asset.sourcePath);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      store.setStatusMessage(`曲绘导入失败：${message}`);
      store.showAlert("资源导入失败", message);
    }
  }, [importProjectAsset, store]);

  const importNativeSource = useCallback(async (source: NativeChartSource) => {
    if (store.bundle && store.dirty && !window.confirm("当前工程有未保存修改，仍要导入并创建新工程吗？")) return;
    try {
      const parsed = parseNativeChart(source.text, "forbidden");
      setNativeImport({
        chart: parsed.chart,
        title: titleFromNativeFileName(source.fileName),
        warnings: parsed.warnings,
      });
      setDifficultyDialog("native");
      if (parsed.warnings.length > 0) {
        store.setStatusMessage(`原生谱面已读取，发现 ${parsed.warnings.length} 条警告`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      store.setStatusMessage(`原生谱面导入失败：${message}`);
      store.showAlert("不支持的谱面文件", message);
    }
  }, [store]);

  const importNativeFile = useCallback(async (file: File) => {
    try {
      await importNativeSource(await readNativeChartFile(file));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      store.showAlert("不支持的谱面文件", message);
    }
  }, [importNativeSource, store]);

  const pickDesktopNativeChart = useCallback(async () => {
    try {
      const source = await openDesktopNativeChart();
      if (source) await importNativeSource(source);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      store.showAlert("不支持的谱面文件", message);
    }
  }, [importNativeSource, store]);

  const loadPortable = useCallback(async (file: File) => {
    try {
      audioTransport.unload();
      const parsed = await parsePortableProjectWithWarnings(file);
      const portableAudio = parsed.bundle.manifest.assets.audio;
      const portableJacket = parsed.bundle.manifest.assets.jacket;
      setAudio({ name: portableAudio, durationUs: 0, waveform: EMPTY_WAVEFORM, transientTimesUs: new Float64Array(), missing: Boolean(portableAudio) });
      setJacket({ name: portableJacket, missing: Boolean(portableJacket) });
      store.loadProject(parsed.bundle);
      const missing = [portableAudio && "音频", portableJacket && "曲绘"].filter(Boolean);
      const messages = [
        ...parsed.warnings,
        ...(missing.length > 0 ? [`便携工程不包含${missing.join("和")}文件，请重新选择`] : []),
      ];
      store.setStatusMessage(messages.length > 0 ? `工程已打开；${messages.join("；")}` : "工程已打开");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      store.setStatusMessage(`工程文件无效：${message}`);
      store.showAlert("工程文件无效", message);
    }
  }, [store]);

  useEffect(() => {
    if (store.bundle?.manifest.assets.audio) return;
    audioTransport.unload();
    setAudio({ durationUs: 0, waveform: EMPTY_WAVEFORM, transientTimesUs: new Float64Array() });
  }, [store.bundle?.manifest.projectId, store.bundle?.manifest.assets.audio]);

  useEffect(() => {
    if (store.bundle?.manifest.assets.jacket) return;
    setJacket({});
  }, [store.bundle?.manifest.projectId, store.bundle?.manifest.assets.jacket]);

  useEffect(() => {
    audioTransport.setPlaybackRate(store.playbackRate);
  }, [store.playbackRate]);

  useEffect(() => {
    audioTransport.setHitSoundVolume(store.hitSoundVolume);
  }, [store.hitSoundVolume]);

  useEffect(() => {
    audioTransport.setMetronomeVolume(store.metronomeVolume);
  }, [store.metronomeVolume]);

  useEffect(() => {
    audioTransport.setMetronomeEnabled(store.metronomeEnabled);
  }, [store.metronomeEnabled]);

  useEffect(() => {
    audioTransport.setHitSoundEvents(chart ? chartHitSoundEvents(chart) : []);
    audioTransport.setMetronomeChart(chart);
  }, [chart]);

  useEffect(() => {
    audioTransport.setLoopRange(store.loopEnabled ? store.loopRange : undefined);
    setPlaybackPositionUs(audioTransport.currentTimeUs());
  }, [store.loopEnabled, store.loopRange]);

  useEffect(() => audioTransport.onEnded(() => {
    useEditorStore.getState().setPlaying(false);
    setPlaybackPositionUs(audioTransport.durationUs());
  }), []);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      const state = useEditorStore.getState();
      if (state.playing) {
        setPlaybackPositionUs(audioTransport.currentTimeUs());
      }
      frame = requestAnimationFrame(update);
    };
    frame = requestAnimationFrame(update);
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (!store.dirty || !store.bundle || store.noteEditGesture) return;
    const bundle = store.bundle;
    const timer = window.setTimeout(() => writeAutosave(bundle), 1_000);
    return () => window.clearTimeout(timer);
  }, [store.bundle, store.dirty, store.noteEditGesture]);

  useEffect(() => {
    if (restoredRef.current) return;
    restoredRef.current = true;
    const autosave = readAutosave();
    if (autosave && window.confirm("检测到上次未正式保存的恢复数据，是否载入？")) {
      store.loadProject(autosave);
      store.setStatusMessage("已恢复自动保存数据");
    }
  }, [store]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const editingText = target?.tagName === "INPUT" || target?.tagName === "TEXTAREA" || target?.tagName === "SELECT";
      const key = event.key.toLowerCase();
      if (!editingText && event.ctrlKey && key === "c") {
        event.preventDefault();
        store.copySelected();
      } else if (!editingText && event.ctrlKey && key === "x") {
        event.preventDefault();
        store.cutSelected();
      } else if (!editingText && event.ctrlKey && key === "v") {
        event.preventDefault();
        store.pasteClipboard();
      } else if (event.ctrlKey && key === "s") {
        event.preventDefault();
        void doSave();
      } else if (event.ctrlKey && key === "z") {
        event.preventDefault();
        event.shiftKey ? store.redo() : store.undo();
      } else if (event.ctrlKey && key === "y") {
        event.preventDefault();
        store.redo();
      } else if (!editingText && (event.key === "Delete" || event.key === "Backspace")) {
        event.preventDefault();
        store.deleteSelected();
      } else if (!editingText && event.code === "Space") {
        event.preventDefault();
        if (!document.querySelector(".timeline-surface:hover")) togglePlayback();
      } else if (!editingText) {
        const shortcuts = ["tap", "hold", "flick-left", "flick-right", "sky-area", "tempo", "scroll", "lane"] as const;
        const index = Number(event.key) - 1;
        if (index >= 0 && index < shortcuts.length) store.setTool(shortcuts[index]);
        if (key === "v") store.setTool("select");
        if (key === "r") store.setTool("time-range");
        if (key === "m") store.mirrorSelected();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [doSave, store, togglePlayback]);

  const requestNewProject = useCallback(() => {
    if (!store.bundle || !store.dirty || window.confirm("当前工程有未保存更改，仍要新建吗？")) {
      setNativeImport(undefined);
      setRequireFolderName(false);
      setDifficultyDialog("create");
    }
  }, [store.bundle, store.dirty]);

  const requestRemoveDifficulty = useCallback(() => {
    if (!chart || !store.activeDifficulty) return;
    const description = `${store.activeDifficulty.toUpperCase()}${chart.level ? `（定数 ${chart.level}）` : ""}`;
    if (window.confirm(`确定移除 ${description}？\n该谱包含 ${chart.notes.length} 个音符和 ${chart.events.length} 个控制事件。`)) {
      store.removeDifficulty(store.activeDifficulty);
    }
  }, [chart, store]);

  const submitDifficulty = useCallback(async (
    difficulty: Difficulty,
    level: string,
    projectName: string,
    folderName: string,
  ) => {
    if (difficultyDialog === "add") {
      store.addDifficulty(difficulty, level);
      setDifficultyDialog(undefined);
      return;
    }
    const bundle = difficultyDialog === "native" && nativeImport
      ? createProjectFromNativeChart(nativeImport.chart, difficulty, level, projectName)
      : createEmptyProject(difficulty, level, projectName);
    try {
      if (isTauriRuntime()) {
        const created = await createDesktopProject(bundle, folderName);
        if (!created) {
          store.setStatusMessage("已取消创建工程");
          return;
        }
        store.loadProject(bundle, created.path);
        const warnings = [
          ...(nativeImport?.warnings ?? []),
          ...created.warnings,
        ];
        store.setStatusMessage(warnings.length > 0
          ? `工程已创建；${warnings.join("；")}`
          : `工程已创建：${created.path}`);
      } else if (difficultyDialog === "native" && nativeImport) {
        store.createImportedProject(bundle);
        if (nativeImport.warnings.length > 0) {
          store.setStatusMessage(`原生谱面已导入，发现 ${nativeImport.warnings.length} 条警告`);
        }
      } else {
        store.createProject(difficulty, level, projectName);
      }
      audioTransport.unload();
      setAudio({ durationUs: 0, waveform: EMPTY_WAVEFORM, transientTimesUs: new Float64Array() });
      setJacket({});
      setNativeImport(undefined);
      setRequireFolderName(false);
      setDifficultyDialog(undefined);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes("PROJECT_FOLDER_EXISTS:")) setRequireFolderName(true);
      store.setStatusMessage(`工程创建失败：${message}`);
      store.showAlert("无法创建工程", message.includes("PROJECT_FOLDER_EXISTS:")
        ? "所选父目录中已存在同名文件夹，请指定新的文件夹名后重试。"
        : message);
    }
  }, [difficultyDialog, nativeImport, store]);

  const dialogDifficulties = difficultyDialog === "add" && store.bundle
    ? DIFFICULTIES.filter((difficulty) => !store.bundle?.charts[difficulty])
    : DIFFICULTIES;

  if (!store.bundle || !store.activeDifficulty || !chart || !timing) {
    return (
      <>
        <WelcomeScreen
          desktopRuntime={isTauriRuntime()}
          onNew={() => { setNativeImport(undefined); setRequireFolderName(false); setDifficultyDialog("create"); }}
          onOpen={doOpen}
          onPortableProject={loadPortable}
          onNativeChartFile={importNativeFile}
          onDesktopNativeChart={pickDesktopNativeChart}
        />
        {difficultyDialog && (
          <DifficultyDialog
            key={difficultyDialog}
            mode={difficultyDialog}
            difficulties={dialogDifficulties}
            desktopRuntime={isTauriRuntime()}
            initialProjectName={nativeImport?.title}
            requireFolderName={requireFolderName}
            onCancel={() => { setRequireFolderName(false); setDifficultyDialog(undefined); }}
            onSubmit={submitDifficulty}
          />
        )}
        {store.alert && <AlertDialog {...store.alert} onClose={store.dismissAlert} />}
      </>
    );
  }

  return (
    <>
      <div className="app-shell">
        <Toolbar
          audioName={audio.name}
          jacketName={jacket.name}
          audioMissing={audio.missing}
          jacketMissing={jacket.missing}
          desktopRuntime={isTauriRuntime()}
          onAudioFile={(file) => { void importProjectAsset("audio", file); }}
          onJacketFile={(file) => { void importProjectAsset("jacket", file); }}
          onDesktopAudio={pickDesktopAudio}
          onDesktopJacket={pickDesktopJacket}
          onPortableProject={loadPortable}
          onNew={requestNewProject}
          onAddDifficulty={() => setDifficultyDialog("add")}
          onRemoveDifficulty={requestRemoveDifficulty}
          onSave={doSave}
          onTogglePlayback={togglePlayback}
          onSeek={seekTo}
        />
        <main className="workspace">
          <ToolPalette />
          <section className={`editor-center with-timeline ${store.timelineCollapsed ? "timeline-collapsed" : "timeline-expanded"} ${store.timingToolsExpanded ? "timing-open" : "timing-closed"}`}>
            <TimelineScrubber
              chart={chart}
              waveform={audio.waveform}
              transientTimesUs={audio.transientTimesUs}
              durationUs={audio.durationUs}
              onScrubStart={pauseForTimelineScrub}
              onSeek={seekTo}
            />
            <ProfileBoundary id="perspective-editor">
              <PerspectiveEditor chart={chart} onSelectionIntent={pauseForTimelineScrub} />
            </ProfileBoundary>
            <footer className="statusbar">
              <span className="status-dot" />
              <StatusMessage />
              <span className="status-spacer" />
              <ProfileBoundary id="time-readout">
                <BeatStatus timing={timing} />
              </ProfileBoundary>
              <span>{chart.notes.length} notes</span>
              <span>{chart.events.length} events</span>
            </footer>
          </section>
          <ProfileBoundary id="inspector">
            <Inspector />
          </ProfileBoundary>
        </main>
      </div>
      {difficultyDialog && (
        <DifficultyDialog
          key={difficultyDialog}
          mode={difficultyDialog}
          difficulties={dialogDifficulties}
          desktopRuntime={isTauriRuntime()}
          initialProjectName={nativeImport?.title}
          requireFolderName={requireFolderName}
          onCancel={() => { setRequireFolderName(false); setDifficultyDialog(undefined); }}
          onSubmit={submitDifficulty}
        />
      )}
      {store.alert && <AlertDialog {...store.alert} onClose={store.dismissAlert} />}
    </>
  );
}
