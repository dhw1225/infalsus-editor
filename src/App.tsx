import { editorShortcutsBlocked } from "./ui/focus";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  chartHitSoundEvents,
  createEmptyProject,
  createProjectFromNativeChart,
  DIFFICULTIES,
  formatBeatPosition,
  parseNativeChart,
  projectBundleSchema,
  titleFromNativeFileName,
  TimingMap,
  type ChartV1,
  type Difficulty,
} from "./core";
import { AudioLoadSupersededError, audioTransport } from "./audio/AudioTransport";
import { EMPTY_WAVEFORM, type WaveformData } from "./audio/waveform";
import { Inspector } from "./components/Inspector";
import { AboutDialog } from "./components/AboutDialog";
import { PerspectiveEditor } from "./components/PerspectiveEditor";
import { AlertDialog, DifficultyDialog, WelcomeScreen } from "./components/ProjectStart";
import { TimelineScrubber } from "./components/TimelineScrubber";
import { Toolbar, type WorkspaceMode } from "./components/Toolbar";
import { ToolPalette } from "./components/ToolPalette";
import {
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
  saveProject,
  suggestProjectFolderName,
  type NativeChartSource,
  type ProjectAssetKind,
  type ProjectAssetSaveSources,
  validateJacketFile,
} from "./persistence/projectPersistence";
import {
  getAppDataRepository,
  migrateLegacyLocalStorage,
  PREFERENCES_SCHEMA_VERSION,
} from "./persistence/appDataRepository";
import { SerialTaskQueue } from "./persistence/serialTaskQueue";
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

const PREVIEW_HOLD_THRESHOLD_MS = 250;

interface PreviewSession {
  token: number;
  originUs: number;
  timerId: number;
  started: boolean;
}

const emptyAudioState = (): AudioUiState => ({
  durationUs: 0,
  waveform: EMPTY_WAVEFORM,
  transientTimesUs: new Float64Array(),
});

function BeatStatus({ timing }: { timing: TimingMap }) {
  const currentTimeUs = usePlaybackPositionStore((state) => state.currentTimeUs);
  return <span>Beat {formatBeatPosition(timing, currentTimeUs)}</span>;
}

function StatusMessage() {
  const statusMessage = useEditorStore((state) => state.statusMessage);
  return <span className="status-message" role="status" aria-live="polite" aria-atomic="true">{statusMessage}</span>;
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
    restoreAutosave: state.restoreAutosave,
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
  const [audio, setAudio] = useState<AudioUiState>(emptyAudioState);
  const [jacket, setJacket] = useState<JacketUiState>({});
  const [difficultyDialog, setDifficultyDialog] = useState<"create" | "add" | "native" | undefined>();
  const [requireFolderName, setRequireFolderName] = useState(false);
  const [nativeImport, setNativeImport] = useState<{ chart: ChartV1; title: string; warnings: string[] }>();
  const [appDataReady, setAppDataReady] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>("edit");
  const [workspaceModeAnnouncement, setWorkspaceModeAnnouncement] = useState("");
  const [activeWorkspaceDrawer, setActiveWorkspaceDrawer] = useState<"tools" | "inspector">();
  const [previewSessionActive, setPreviewSessionActive] = useState(false);
  const [playbackPending, setPlaybackPending] = useState(false);
  const appDataInitializationRef = useRef(0);
  const toolsDrawerRef = useRef<HTMLDivElement>(null);
  const inspectorDrawerRef = useRef<HTMLDivElement>(null);
  const toolsDrawerTriggerRef = useRef<HTMLButtonElement>(null);
  const inspectorDrawerTriggerRef = useRef<HTMLButtonElement>(null);
  const audioRef = useRef(audio);
  const jacketRef = useRef(jacket);
  const assetLoadGenerationRef = useRef<Record<ProjectAssetKind, number>>({ audio: 0, jacket: 0 });
  const projectSessionEpochRef = useRef(0);
  const projectLoadGenerationRef = useRef(0);
  const nativeImportGenerationRef = useRef(0);
  const projectCreationPendingRef = useRef(false);
  const writeQueueRef = useRef(new SerialTaskQueue());
  const playbackToggleGenerationRef = useRef(0);
  const playbackStartPendingRef = useRef(false);
  const previewSessionRef = useRef<PreviewSession | undefined>(undefined);
  const previewSessionTokenRef = useRef(0);
  const timing = useMemo(() => chart ? new TimingMap(chart) : undefined, [chart]);

  const clearRecoveryData = useCallback(() => {
    void getAppDataRepository()
      .then((repository) => repository.clearAutosave())
      .catch((error) => console.warn("Unable to clear autosave after a successful project save", error));
  }, []);

  const updateAudio = useCallback((next: AudioUiState | ((current: AudioUiState) => AudioUiState)) => {
    const resolved = typeof next === "function" ? next(audioRef.current) : next;
    audioRef.current = resolved;
    setAudio(resolved);
  }, []);

  const updateJacket = useCallback((next: JacketUiState | ((current: JacketUiState) => JacketUiState)) => {
    const resolved = typeof next === "function" ? next(jacketRef.current) : next;
    jacketRef.current = resolved;
    setJacket(resolved);
  }, []);

  const finishPreview = useCallback((updateUi = true): boolean => {
    const session = previewSessionRef.current;
    if (!session) return false;
    previewSessionRef.current = undefined;
    ++previewSessionTokenRef.current;
    window.clearTimeout(session.timerId);
    audioTransport.pause();
    const restoredUs = audioTransport.seek(session.originUs);
    setPlaybackPositionUs(restoredUs);
    useEditorStore.getState().setPlaying(false);
    if (updateUi) setPreviewSessionActive(false);
    return true;
  }, []);

  const startPreview = useCallback(async (session: PreviewSession) => {
    if (previewSessionRef.current?.token !== session.token) return;
    session.started = true;
    try {
      await audioTransport.play(session.originUs);
      if (previewSessionRef.current?.token !== session.token) return;
      if (audioTransport.isPlaying()) {
        useEditorStore.getState().setPlaying(true);
      } else {
        setPlaybackPositionUs(audioTransport.currentTimeUs());
      }
    } catch (error) {
      if (previewSessionRef.current?.token !== session.token) return;
      finishPreview();
      useEditorStore.getState().setStatusMessage(
        `无法启动音频预览：${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }, [finishPreview]);

  const beginPreviewPress = useCallback(() => {
    const state = useEditorStore.getState();
    if (
      previewSessionRef.current
      || state.playing
      || playbackStartPendingRef.current
      || audioTransport.isPlaying()
    ) return;
    const session: PreviewSession = {
      token: ++previewSessionTokenRef.current,
      originUs: playbackPositionUs(),
      timerId: 0,
      started: false,
    };
    previewSessionRef.current = session;
    setPreviewSessionActive(true);
    session.timerId = window.setTimeout(() => {
      if (previewSessionRef.current?.token !== session.token) return;
      void startPreview(session);
    }, PREVIEW_HOLD_THRESHOLD_MS);
    void audioTransport.prepareForPlayback().catch((error: unknown) => {
      if (previewSessionRef.current?.token !== session.token) return;
      finishPreview();
      useEditorStore.getState().setStatusMessage(
        `无法准备音频预览：${error instanceof Error ? error.message : String(error)}`,
      );
    });
  }, [finishPreview, startPreview]);

  const beginProjectSession = useCallback(() => {
    finishPreview();
    const epoch = ++projectSessionEpochRef.current;
    ++assetLoadGenerationRef.current.audio;
    ++assetLoadGenerationRef.current.jacket;
    ++nativeImportGenerationRef.current;
    ++playbackToggleGenerationRef.current;
    playbackStartPendingRef.current = false;
    setPlaybackPending(false);
    audioTransport.unload();
    useEditorStore.getState().setPlaying(false);
    setPlaybackPositionUs(0);
    updateAudio(emptyAudioState());
    updateJacket({});
    setWorkspaceMode("edit");
    setWorkspaceModeAnnouncement("");
    setActiveWorkspaceDrawer(undefined);
    return epoch;
  }, [finishPreview, updateAudio, updateJacket]);

  const seekTo = useCallback((timeUs: number) => {
    finishPreview();
    setPlaybackPositionUs(audioTransport.seek(timeUs));
    if (!audioTransport.isPlaying()) useEditorStore.getState().setPlaying(false);
  }, [finishPreview]);

  const pauseForEditorInteraction = useCallback(() => {
    if (finishPreview()) return;
    ++playbackToggleGenerationRef.current;
    playbackStartPendingRef.current = false;
    setPlaybackPending(false);
    const pausedAt = audioTransport.isPlaying()
      ? audioTransport.pause()
      : audioTransport.seek(playbackPositionUs());
    setPlaybackPositionUs(pausedAt);
    useEditorStore.getState().setPlaying(false);
  }, [finishPreview]);

  const loadAudio = useCallback(async (
    file: File,
    sourcePath?: string,
    epoch = projectSessionEpochRef.current,
  ) => {
    if (epoch !== projectSessionEpochRef.current) throw new AudioLoadSupersededError();
    finishPreview();
    useEditorStore.getState().setPlaying(false);
    const result = await audioTransport.load(file);
    if (epoch !== projectSessionEpochRef.current) throw new AudioLoadSupersededError();
    updateAudio({ ...result, sourcePath });
    useEditorStore.getState().setLoopRange(undefined);
    setPlaybackPositionUs(0);
    return result;
  }, [finishPreview, updateAudio]);

  const togglePlayback = useCallback(async () => {
    if (previewSessionRef.current) return;
    if (store.playing || playbackStartPendingRef.current || audioTransport.isPlaying()) {
      ++playbackToggleGenerationRef.current;
      playbackStartPendingRef.current = false;
      setPlaybackPending(false);
      const pausedAt = audioTransport.pause();
      setPlaybackPositionUs(pausedAt);
      store.setPlaying(false);
      return;
    }
    const generation = ++playbackToggleGenerationRef.current;
    playbackStartPendingRef.current = true;
    setPlaybackPending(true);
    try {
      await audioTransport.play(playbackPositionUs());
      if (generation === playbackToggleGenerationRef.current && audioTransport.isPlaying()) {
        store.setPlaying(true);
      }
    } catch (error) {
      if (generation === playbackToggleGenerationRef.current) {
        store.setStatusMessage(`无法启动音频预览：${error instanceof Error ? error.message : String(error)}`);
      }
    } finally {
      if (generation === playbackToggleGenerationRef.current) {
        playbackStartPendingRef.current = false;
        setPlaybackPending(false);
      }
    }
  }, [store]);

  useEffect(() => {
    const cancel = () => { finishPreview(); };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") cancel();
    };
    window.addEventListener("blur", cancel);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("blur", cancel);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      finishPreview(false);
    };
  }, [finishPreview]);

  const doSave = useCallback(async () => {
    const state = useEditorStore.getState();
    if (!state.bundle) return;
    const bundleToSave = state.bundle;
    const epoch = projectSessionEpochRef.current;
    const audioToSave = { ...audioRef.current };
    const jacketToSave = { ...jacketRef.current };
    state.setStatusMessage("正在保存…");
    await writeQueueRef.current.run(async () => {
      if (epoch !== projectSessionEpochRef.current) return;
      try {
        const assetSources: ProjectAssetSaveSources = {};
        if (audioToSave.sourcePath) {
          assetSources.audio = { sourcePath: audioToSave.sourcePath, allowOverwrite: audioToSave.allowOverwrite };
        }
        if (jacketToSave.sourcePath) {
          assetSources.jacket = { sourcePath: jacketToSave.sourcePath, allowOverwrite: jacketToSave.allowOverwrite };
        }
        const currentPath = useEditorStore.getState().projectPath;
        let result;
        if (isTauriRuntime() && !currentPath) {
          result = await createDesktopProject(
            bundleToSave,
            suggestProjectFolderName(bundleToSave.manifest.metadata.title),
          );
          if (result?.path && Object.keys(assetSources).length > 0) {
            result = await saveProject(bundleToSave, result.path, assetSources);
          }
        } else {
          result = await saveProject(bundleToSave, currentPath, assetSources);
        }
        if (epoch !== projectSessionEpochRef.current) return;
        const current = useEditorStore.getState();
        if (!result) {
          current.setStatusMessage("已取消保存");
          return;
        }
        const savedSnapshotIsCurrent = current.bundle === bundleToSave;
        current.markSaved(result.path, bundleToSave);
        if (isTauriRuntime() && result.path) {
          if (audioToSave.name && audioToSave.sourcePath && audioRef.current.sourcePath === audioToSave.sourcePath) {
            updateAudio((value) => ({
              ...value,
              sourcePath: desktopProjectAssetPath(result.path!, audioToSave.name!),
              allowOverwrite: false,
            }));
          }
          if (jacketToSave.name && jacketToSave.sourcePath && jacketRef.current.sourcePath === jacketToSave.sourcePath) {
            updateJacket((value) => ({
              ...value,
              sourcePath: desktopProjectAssetPath(result.path!, jacketToSave.name!),
              allowOverwrite: false,
            }));
          }
        }
        if (savedSnapshotIsCurrent) clearRecoveryData();
        if (result.warnings.length > 0) {
          current.setStatusMessage(`${savedSnapshotIsCurrent ? "工程已保存" : "已保存快照，仍有后续修改未保存"}；${result.warnings.join("；")}`);
        }
      } catch (error) {
        if (epoch === projectSessionEpochRef.current) {
          useEditorStore.getState().setStatusMessage(`保存失败：${error instanceof Error ? error.message : String(error)}`);
        }
      }
    });
  }, [clearRecoveryData, updateAudio, updateJacket]);

  const doOpen = useCallback(async () => {
    const requestGeneration = ++projectLoadGenerationRef.current;
    try {
      const result = await openDesktopProject();
      if (requestGeneration !== projectLoadGenerationRef.current) return;
      if (result) {
        const epoch = beginProjectSession();
        store.loadProject(result.bundle, result.path);
        const projectIsCurrent = () => projectSessionEpochRef.current === epoch;
        const messages = [...result.warnings];
        const audioPath = result.bundle.manifest.assets.audio;
        if (audioPath) {
          try {
            const asset = await readDesktopProjectAudio(result.path, audioPath);
            if (!projectIsCurrent()) return;
            if (asset) await loadAudio(asset.file, asset.sourcePath, epoch);
            if (!projectIsCurrent()) return;
          } catch (error) {
            if (error instanceof AudioLoadSupersededError) return;
            if (!projectIsCurrent()) return;
            updateAudio({ ...emptyAudioState(), name: audioPath, missing: true });
            messages.push(`找不到或无法读取音频 ${audioPath}，请重新选择`);
          }
        }
        const jacketPath = result.bundle.manifest.assets.jacket;
        if (jacketPath) {
          try {
            const asset = await readDesktopProjectAsset(result.path, jacketPath);
            if (!asset) throw new Error("Missing jacket");
            await validateJacketFile(asset.file);
            if (!projectIsCurrent()) return;
            updateJacket({ name: jacketPath, sourcePath: asset.sourcePath });
          } catch {
            if (!projectIsCurrent()) return;
            updateJacket({ name: jacketPath, missing: true });
            messages.push(`找不到或无法读取曲绘 ${jacketPath}，请重新选择`);
          }
        }
        if (!projectIsCurrent()) return;
        store.setStatusMessage(messages.length > 0
          ? `工程已打开；${messages.join("；")}`
          : "工程已打开");
      }
    } catch (error) {
      if (error instanceof AudioLoadSupersededError) return;
      if (requestGeneration !== projectLoadGenerationRef.current) return;
      const message = error instanceof Error ? error.message : String(error);
      useEditorStore.getState().setStatusMessage(`打开失败：${message}`);
      useEditorStore.getState().showAlert("无法打开工程", message);
    }
  }, [beginProjectSession, loadAudio, store, updateAudio, updateJacket]);

  const importProjectAsset = useCallback(async (
    kind: ProjectAssetKind,
    file: File,
    sourcePath?: string,
  ) => {
    const state = useEditorStore.getState();
    if (!state.bundle) return;
    if (state.noteEditGesture) {
      state.setStatusMessage("请先完成或取消当前编辑手势，再导入工程资源");
      return;
    }
    const epoch = projectSessionEpochRef.current;
    const generation = ++assetLoadGenerationRef.current[kind];
    const importIsCurrent = () => (
      assetLoadGenerationRef.current[kind] === generation
      && projectSessionEpochRef.current === epoch
    );
    const relativePath = file.name.replace(/[\\/]/g, "-");
    let allowOverwrite = false;
    try {
      const candidate = structuredClone(state.bundle);
      candidate.manifest.assets[kind] = relativePath;
      const candidateResult = projectBundleSchema.safeParse(candidate);
      if (!candidateResult.success) {
        throw new Error(candidateResult.error.issues[0]?.message ?? "资源文件名与工程文件冲突");
      }
      if (kind === "jacket") {
        await validateJacketFile(file);
        if (!importIsCurrent()) return;
      }
      if (isTauriRuntime() && state.projectPath && sourcePath) {
        const status = await inspectDesktopProjectAsset(state.projectPath, sourcePath, relativePath);
        if (!importIsCurrent()) return;
        if (status === "conflict") {
          const accepted = window.confirm(`工程目录中已有 ${relativePath}，是否用新文件原子替换？`);
          if (!accepted) {
            state.setStatusMessage("已取消资源替换");
            return;
          }
          allowOverwrite = true;
        }
      }

      pauseForEditorInteraction();
      let decodedAudio: Awaited<ReturnType<typeof audioTransport.load>> | undefined;
      if (kind === "audio") {
        state.setStatusMessage("正在解码音频…");
        decodedAudio = await audioTransport.load(file);
        if (!importIsCurrent()) return;
      }
      if (!importIsCurrent()) return;

      const stateBeforeCommit = useEditorStore.getState();
      if (!stateBeforeCommit.bundle || stateBeforeCommit.noteEditGesture) {
        throw new Error("工程状态已变化，请完成当前编辑后重试");
      }
      const currentCandidate = structuredClone(stateBeforeCommit.bundle);
      currentCandidate.manifest.assets[kind] = relativePath;
      const currentCandidateResult = projectBundleSchema.safeParse(currentCandidate);
      if (!currentCandidateResult.success) {
        throw new Error(currentCandidateResult.error.issues[0]?.message ?? "资源文件名与工程文件冲突");
      }
      const referenceChanged = stateBeforeCommit.bundle.manifest.assets[kind] !== relativePath;
      if (referenceChanged) {
        const committed = stateBeforeCommit.execute(
          kind === "audio" ? "设置工程音频" : "设置工程曲绘",
          (draft) => {
            draft.manifest.assets[kind] = relativePath;
          },
        );
        if (!committed) throw new Error("工程资源引用未能提交，请重试");
      }

      if (kind === "audio" && decodedAudio) {
        updateAudio({ ...decodedAudio, sourcePath, allowOverwrite });
        setPlaybackPositionUs(0);
      } else {
        updateJacket({ name: relativePath, sourcePath, allowOverwrite });
      }

      const latest = useEditorStore.getState();
      if (isTauriRuntime() && latest.bundle && latest.projectPath && sourcePath) {
        const bundleToArchive = latest.bundle;
        const projectPath = latest.projectPath;
        const assetSources: ProjectAssetSaveSources = {};
        const currentAudio = audioRef.current;
        const currentJacket = jacketRef.current;
        const nextAudio = kind === "audio"
          ? { sourcePath, allowOverwrite }
          : currentAudio.sourcePath ? { sourcePath: currentAudio.sourcePath, allowOverwrite: currentAudio.allowOverwrite } : undefined;
        const nextJacket = kind === "jacket"
          ? { sourcePath, allowOverwrite }
          : currentJacket.sourcePath ? { sourcePath: currentJacket.sourcePath, allowOverwrite: currentJacket.allowOverwrite } : undefined;
        if (nextAudio) assetSources.audio = nextAudio;
        if (nextJacket) assetSources.jacket = nextJacket;
        const result = await writeQueueRef.current.run(async () => {
          if (!importIsCurrent()) return undefined;
          return saveProject(bundleToArchive, projectPath, assetSources);
        });
        if (!result) throw new Error("资源保存已取消");
        if (!importIsCurrent()) return;
        const storedPath = desktopProjectAssetPath(projectPath, relativePath);
        if (kind === "audio") {
          updateAudio((current) => ({ ...current, sourcePath: storedPath, allowOverwrite: false, missing: false }));
        } else {
          updateJacket({ name: relativePath, sourcePath: storedPath, allowOverwrite: false, missing: false });
        }
        const current = useEditorStore.getState();
        const savedSnapshotIsCurrent = current.bundle === bundleToArchive;
        current.markSaved(result.path, bundleToArchive);
        if (savedSnapshotIsCurrent) clearRecoveryData();
        current.setStatusMessage(result.warnings.length > 0
          ? `资源已归档并保存；${result.warnings.join("；")}${savedSnapshotIsCurrent ? "" : "；仍有后续修改未保存"}`
          : `${kind === "audio" ? "音频" : "曲绘"}已归档到工程目录并保存${savedSnapshotIsCurrent ? "" : "；仍有后续修改未保存"}`);
      } else {
        state.setStatusMessage(`${kind === "audio" ? "音频" : "曲绘"}已载入；便携工程不会嵌入资源文件`);
      }
    } catch (error) {
      if (error instanceof AudioLoadSupersededError) return;
      if (!importIsCurrent()) return;
      const message = error instanceof Error ? error.message : String(error);
      useEditorStore.getState().setStatusMessage(`${kind === "audio" ? "音频" : "曲绘"}导入失败：${message}`);
      useEditorStore.getState().showAlert("资源导入失败", message);
    }
  }, [clearRecoveryData, pauseForEditorInteraction, updateAudio, updateJacket]);

  const pickDesktopAudio = useCallback(async () => {
    const epoch = projectSessionEpochRef.current;
    const generation = ++assetLoadGenerationRef.current.audio;
    try {
      const asset = await openDesktopAudio();
      if (epoch !== projectSessionEpochRef.current
        || generation !== assetLoadGenerationRef.current.audio) return;
      if (asset) await importProjectAsset("audio", asset.file, asset.sourcePath);
    } catch (error) {
      if (epoch !== projectSessionEpochRef.current
        || generation !== assetLoadGenerationRef.current.audio) return;
      const message = error instanceof Error ? error.message : String(error);
      store.setStatusMessage(`音频导入失败：${message}`);
      store.showAlert("资源导入失败", message);
    }
  }, [importProjectAsset, store]);

  const pickDesktopJacket = useCallback(async () => {
    const epoch = projectSessionEpochRef.current;
    const generation = ++assetLoadGenerationRef.current.jacket;
    try {
      const asset = await openDesktopJacket();
      if (epoch !== projectSessionEpochRef.current
        || generation !== assetLoadGenerationRef.current.jacket) return;
      if (asset) await importProjectAsset("jacket", asset.file, asset.sourcePath);
    } catch (error) {
      if (epoch !== projectSessionEpochRef.current
        || generation !== assetLoadGenerationRef.current.jacket) return;
      const message = error instanceof Error ? error.message : String(error);
      store.setStatusMessage(`曲绘导入失败：${message}`);
      store.showAlert("资源导入失败", message);
    }
  }, [importProjectAsset, store]);

  const importNativeSource = useCallback(async (source: NativeChartSource) => {
    try {
      const parsed = parseNativeChart(source.text, "forbidden");
      const state = useEditorStore.getState();
      if (state.bundle && state.dirty && !window.confirm("当前工程有未保存修改，仍要导入并创建新工程吗？")) return;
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
    const generation = ++nativeImportGenerationRef.current;
    try {
      const source = await readNativeChartFile(file);
      if (generation !== nativeImportGenerationRef.current) return;
      await importNativeSource(source);
    } catch (error) {
      if (generation !== nativeImportGenerationRef.current) return;
      const message = error instanceof Error ? error.message : String(error);
      store.showAlert("不支持的谱面文件", message);
    }
  }, [importNativeSource, store]);

  const pickDesktopNativeChart = useCallback(async () => {
    const generation = ++nativeImportGenerationRef.current;
    try {
      const source = await openDesktopNativeChart();
      if (generation !== nativeImportGenerationRef.current) return;
      if (source) await importNativeSource(source);
    } catch (error) {
      if (generation !== nativeImportGenerationRef.current) return;
      const message = error instanceof Error ? error.message : String(error);
      store.showAlert("不支持的谱面文件", message);
    }
  }, [importNativeSource, store]);

  const loadPortable = useCallback(async (file: File) => {
    const requestGeneration = ++projectLoadGenerationRef.current;
    try {
      const parsed = await parsePortableProjectWithWarnings(file);
      if (requestGeneration !== projectLoadGenerationRef.current) return;
      const state = useEditorStore.getState();
      if (state.bundle && state.dirty && !window.confirm("当前工程有未保存修改，仍要导入便携工程吗？")) {
        state.setStatusMessage("已取消导入便携工程");
        return;
      }
      beginProjectSession();
      const portableAudio = parsed.bundle.manifest.assets.audio;
      const portableJacket = parsed.bundle.manifest.assets.jacket;
      updateAudio({ ...emptyAudioState(), name: portableAudio, missing: Boolean(portableAudio) });
      updateJacket({ name: portableJacket, missing: Boolean(portableJacket) });
      state.loadProject(parsed.bundle);
      const missing = [portableAudio && "音频", portableJacket && "曲绘"].filter(Boolean);
      const messages = [
        ...parsed.warnings,
        ...(missing.length > 0 ? [`便携工程不包含${missing.join("和")}文件，请重新选择`] : []),
      ];
      state.setStatusMessage(messages.length > 0 ? `工程已打开；${messages.join("；")}` : "工程已打开");
    } catch (error) {
      if (requestGeneration !== projectLoadGenerationRef.current) return;
      const message = error instanceof Error ? error.message : String(error);
      useEditorStore.getState().setStatusMessage(`工程文件无效：${message}`);
      useEditorStore.getState().showAlert("工程文件无效", message);
    }
  }, [beginProjectSession, updateAudio, updateJacket]);

  useEffect(() => {
    if (store.bundle?.manifest.assets.audio) return;
    finishPreview();
    audioTransport.unload();
    updateAudio(emptyAudioState());
  }, [finishPreview, store.bundle?.manifest.projectId, store.bundle?.manifest.assets.audio, updateAudio]);

  useEffect(() => {
    if (store.bundle?.manifest.assets.jacket) return;
    updateJacket({});
  }, [store.bundle?.manifest.projectId, store.bundle?.manifest.assets.jacket, updateJacket]);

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
    if (!appDataReady || !store.dirty || !store.bundle || store.noteEditGesture) return;
    const bundle = store.bundle;
    const timer = window.setTimeout(() => {
      void getAppDataRepository()
        .then((repository) => repository.writeAutosave(bundle))
        .catch((error) => console.warn("Unable to write autosave", error));
    }, 1_000);
    return () => window.clearTimeout(timer);
  }, [appDataReady, store.bundle, store.dirty, store.noteEditGesture]);

  useEffect(() => {
    const generation = ++appDataInitializationRef.current;
    const isCurrent = () => appDataInitializationRef.current === generation;
    void (async () => {
      try {
        const repository = await getAppDataRepository();
        const migration = await migrateLegacyLocalStorage(repository);
        const preferences = await repository.readPreferences();
        if (!isCurrent()) return;
        if (preferences) {
          const state = useEditorStore.getState();
          state.setHitSoundVolume(preferences.hitSoundVolume);
          state.setMetronomeVolume(preferences.metronomeVolume);
        }
        const autosave = await repository.readAutosave();
        if (!isCurrent()) return;
        if (migration.warning) {
          useEditorStore.getState().setStatusMessage(`旧设置迁移失败，原数据已保留：${migration.warning}`);
        }
        if (autosave && window.confirm("检测到上次未正式保存的恢复数据，是否载入？")) {
          beginProjectSession();
          useEditorStore.getState().restoreAutosave(autosave);
        }
      } catch (error) {
        console.warn("Unable to initialize application data", error);
      } finally {
        if (isCurrent()) setAppDataReady(true);
      }
    })();
    return () => {
      if (appDataInitializationRef.current === generation) {
        ++appDataInitializationRef.current;
      }
    };
  }, [beginProjectSession]);

  useEffect(() => {
    if (!appDataReady) return;
    const timer = window.setTimeout(() => {
      void getAppDataRepository()
        .then((repository) => repository.writePreferences({
          schemaVersion: PREFERENCES_SCHEMA_VERSION,
          hitSoundVolume: store.hitSoundVolume,
          metronomeVolume: store.metronomeVolume,
        }))
        .catch((error) => console.warn("Unable to save application preferences", error));
    }, 300);
    return () => window.clearTimeout(timer);
  }, [appDataReady, store.hitSoundVolume, store.metronomeVolume]);

  const toggleWorkspaceMode = useCallback(() => {
    const nextMode: WorkspaceMode = workspaceMode === "edit" ? "focus" : "edit";
    setActiveWorkspaceDrawer(undefined);
    setWorkspaceMode(nextMode);
    setWorkspaceModeAnnouncement(nextMode === "focus" ? "已进入沉浸模式" : "已返回编辑模式");
  }, [workspaceMode]);

  const closeWorkspaceDrawer = useCallback((restoreFocus = true) => {
    const closingDrawer = activeWorkspaceDrawer;
    setActiveWorkspaceDrawer(undefined);
    if (!restoreFocus || !closingDrawer) return;
    window.requestAnimationFrame(() => {
      const trigger = closingDrawer === "tools"
        ? toolsDrawerTriggerRef.current
        : inspectorDrawerTriggerRef.current;
      trigger?.focus({ preventScroll: true });
    });
  }, [activeWorkspaceDrawer]);

  const toggleWorkspaceDrawer = useCallback((drawer: "tools" | "inspector") => {
    setActiveWorkspaceDrawer((current) => current === drawer ? undefined : drawer);
  }, []);

  useEffect(() => {
    if (!activeWorkspaceDrawer) return;
    const focusTimer = window.setTimeout(() => {
      const drawer = activeWorkspaceDrawer === "tools" ? toolsDrawerRef.current : inspectorDrawerRef.current;
      drawer?.focus({ preventScroll: true });
    }, 220);
    return () => window.clearTimeout(focusTimer);
  }, [activeWorkspaceDrawer]);

  useEffect(() => {
    if (!activeWorkspaceDrawer) return;
    const drawer = activeWorkspaceDrawer === "tools"
      ? toolsDrawerRef.current
      : inspectorDrawerRef.current;
    if (!drawer) return;
    const onDrawerKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const focusable = Array.from(drawer.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
      )).filter((element) => !element.hidden && element.getAttribute("aria-hidden") !== "true");
      if (focusable.length === 0) {
        event.preventDefault();
        drawer.focus({ preventScroll: true });
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === drawer)) {
        event.preventDefault();
        last.focus({ preventScroll: true });
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    };
    drawer.addEventListener("keydown", onDrawerKeyDown);
    return () => drawer.removeEventListener("keydown", onDrawerKeyDown);
  }, [activeWorkspaceDrawer]);

  useEffect(() => {
    const narrowWorkspace = window.matchMedia("(max-width: 980px)");
    const clearDesktopDrawer = (event: MediaQueryListEvent) => {
      if (!event.matches) setActiveWorkspaceDrawer(undefined);
    };
    narrowWorkspace.addEventListener("change", clearDesktopDrawer);
    return () => narrowWorkspace.removeEventListener("change", clearDesktopDrawer);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const editingText = target?.tagName === "INPUT" || target?.tagName === "TEXTAREA" || target?.tagName === "SELECT";
      const key = event.key.toLowerCase();
      if (event.key === "Escape" && activeWorkspaceDrawer) {
        event.preventDefault();
        closeWorkspaceDrawer();
      } else if (editorShortcutsBlocked(event)) {
        return;
      } else if (event.key === "F10" && store.bundle) {
        event.preventDefault();
        toggleWorkspaceMode();
      } else if (!editingText && event.ctrlKey && key === "c") {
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
      } else if (!editingText && event.ctrlKey && key === "z") {
        event.preventDefault();
        event.shiftKey ? store.redo() : store.undo();
      } else if (!editingText && event.ctrlKey && key === "y") {
        event.preventDefault();
        store.redo();
      } else if (!editingText && (event.key === "Delete" || event.key === "Backspace")) {
        event.preventDefault();
        store.deleteSelected();
      } else if (!editingText && event.code === "Space") {
        event.preventDefault();
        if (!document.querySelector(".timeline-surface:hover")) togglePlayback();
      } else if (!editingText && !event.ctrlKey && !event.metaKey && !event.altKey) {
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
  }, [activeWorkspaceDrawer, closeWorkspaceDrawer, doSave, store, togglePlayback, toggleWorkspaceMode]);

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
    if (projectCreationPendingRef.current) return;
    projectCreationPendingRef.current = true;
    const createsProject = difficultyDialog !== "add";
    const requestGeneration = createsProject
      ? ++projectLoadGenerationRef.current
      : projectLoadGenerationRef.current;
    const bundle = difficultyDialog === "native" && nativeImport
      ? createProjectFromNativeChart(nativeImport.chart, difficulty, level, projectName)
      : createEmptyProject(difficulty, level, projectName);
    try {
      if (difficultyDialog === "add") {
        store.addDifficulty(difficulty, level);
        setDifficultyDialog(undefined);
        return;
      }
      if (isTauriRuntime()) {
        const created = await createDesktopProject(bundle, folderName);
        if (requestGeneration !== projectLoadGenerationRef.current) return;
        if (!created) {
          store.setStatusMessage("已取消创建工程");
          return;
        }
        beginProjectSession();
        store.loadProject(bundle, created.path);
        const warnings = [
          ...(nativeImport?.warnings ?? []),
          ...created.warnings,
        ];
        store.setStatusMessage(warnings.length > 0
          ? `工程已创建；${warnings.join("；")}`
          : `工程已创建：${created.path}`);
      } else if (difficultyDialog === "native" && nativeImport) {
        beginProjectSession();
        store.createImportedProject(bundle);
        if (nativeImport.warnings.length > 0) {
          store.setStatusMessage(`原生谱面已导入，发现 ${nativeImport.warnings.length} 条警告`);
        }
      } else {
        beginProjectSession();
        store.createProject(difficulty, level, projectName);
      }
      setNativeImport(undefined);
      setRequireFolderName(false);
      setDifficultyDialog(undefined);
    } catch (error) {
      if (requestGeneration !== projectLoadGenerationRef.current) return;
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes("PROJECT_FOLDER_EXISTS:")) setRequireFolderName(true);
      store.setStatusMessage(`工程创建失败：${message}`);
      store.showAlert("无法创建工程", message.includes("PROJECT_FOLDER_EXISTS:")
        ? "所选父目录中已存在同名文件夹，请指定新的文件夹名后重试。"
        : message);
    } finally {
      projectCreationPendingRef.current = false;
    }
  }, [beginProjectSession, difficultyDialog, nativeImport, store]);

  const dialogDifficulties = difficultyDialog === "add" && store.bundle
    ? DIFFICULTIES.filter((difficulty) => !store.bundle?.charts[difficulty])
    : DIFFICULTIES;

  if (!store.bundle || !store.activeDifficulty || !chart || !timing) {
    return (
      <>
        <WelcomeScreen
          onAbout={() => setAboutOpen(true)}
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
        <AboutDialog desktopRuntime={isTauriRuntime()} open={aboutOpen} onClose={() => setAboutOpen(false)} />
      </>
    );
  }

  return (
    <>
      <div
        className={`app-shell workspace-mode-${workspaceMode}`}
        data-workspace-mode={workspaceMode}
      >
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
          previewSessionActive={previewSessionActive}
          previewDisabled={store.playing || playbackPending || audioTransport.isPlaying()}
          playbackPending={playbackPending}
          onPreviewPressStart={beginPreviewPress}
          onPreviewPressEnd={() => { finishPreview(); }}
          onPreviewPressCancel={() => { finishPreview(); }}
          onSeek={seekTo}
          onAbout={() => setAboutOpen(true)}
          workspaceMode={workspaceMode}
          onToggleWorkspaceMode={toggleWorkspaceMode}
        />
        <main
          className={`workspace ${activeWorkspaceDrawer ? `drawer-${activeWorkspaceDrawer}-open` : ""}`}
          aria-label="制谱工作区"
          data-canvas-interaction={activeWorkspaceDrawer ? "blocked" : "active"}
          data-timeline-collapsed={store.timelineCollapsed}
          data-timing-tools-expanded={store.timingToolsExpanded}
        >
          <div
            ref={toolsDrawerRef}
            id="workspace-tools-panel"
            className="workspace-panel workspace-tools-panel"
            role={activeWorkspaceDrawer === "tools" ? "dialog" : "region"}
            aria-modal={activeWorkspaceDrawer === "tools" ? true : undefined}
            aria-label="制谱工具"
            tabIndex={-1}
          >
            <ToolPalette />
          </div>
          <section
            id="chart-editor-panel"
            role="tabpanel"
            aria-labelledby={`difficulty-tab-${store.activeDifficulty}`}
            className={`editor-center with-timeline ${store.timelineCollapsed ? "timeline-collapsed" : "timeline-expanded"} ${store.timingToolsExpanded ? "timing-open" : "timing-closed"}`}
            inert={activeWorkspaceDrawer ? true : undefined}
          >
            <TimelineScrubber
              chart={chart}
              waveform={audio.waveform}
              transientTimesUs={audio.transientTimesUs}
              durationUs={audio.durationUs}
              onScrubStart={pauseForEditorInteraction}
              onSeek={seekTo}
            />
            <ProfileBoundary id="perspective-editor">
              <PerspectiveEditor
                chart={chart}
                onSelectionIntent={pauseForEditorInteraction}
                onSeek={seekTo}
              />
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
          <div
            ref={inspectorDrawerRef}
            id="workspace-inspector-panel"
            className="workspace-panel workspace-inspector-panel"
            role={activeWorkspaceDrawer === "inspector" ? "dialog" : "region"}
            aria-modal={activeWorkspaceDrawer === "inspector" ? true : undefined}
            aria-label="属性检查器"
            tabIndex={-1}
          >
            <ProfileBoundary id="inspector">
              <Inspector />
            </ProfileBoundary>
          </div>
          <div className="workspace-drawer-controls" aria-label="工作区面板">
            <button
              ref={toolsDrawerTriggerRef}
              className="workspace-drawer-trigger tools-trigger"
              type="button"
              aria-controls="workspace-tools-panel"
              aria-expanded={activeWorkspaceDrawer === "tools"}
              onClick={() => toggleWorkspaceDrawer("tools")}
            >
              工具
            </button>
            <button
              ref={inspectorDrawerTriggerRef}
              className="workspace-drawer-trigger inspector-trigger"
              type="button"
              aria-controls="workspace-inspector-panel"
              aria-expanded={activeWorkspaceDrawer === "inspector"}
              onClick={() => toggleWorkspaceDrawer("inspector")}
            >
              检查器
            </button>
          </div>
          {activeWorkspaceDrawer && (
            <button
              className="workspace-drawer-backdrop"
              type="button"
              aria-label="关闭工作区面板"
              onClick={() => closeWorkspaceDrawer()}
            />
          )}
        </main>
        <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
          {workspaceModeAnnouncement}
        </span>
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
      <AboutDialog desktopRuntime={isTauriRuntime()} open={aboutOpen} onClose={() => setAboutOpen(false)} />
    </>
  );
}
