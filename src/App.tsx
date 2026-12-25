import { useCallback, useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  chartHitSoundEvents,
  createEmptyProject,
  createProjectFromNativeChart,
  DIFFICULTIES,
  parseNativeChart,
  projectBundleSchema,
  titleFromNativeFileName,
  type ChartV1,
  type Difficulty,
} from "./core";
import { AudioLoadSupersededError, audioTransport } from "./audio/AudioTransport";
import { EMPTY_WAVEFORM, type WaveformData } from "./audio/waveform";
import { EditorWorkspace } from "./components/workspace/EditorWorkspace";
import { PlaytestWorkspace } from "./components/playtest/PlaytestWorkspace";
import { selectedRange, type PracticeSource } from "./playtest/practice";
import { DEFAULT_PLAYTEST, type PlaytestPreferences } from "./playtest/preferences";
import type { Target } from "./core/playtest";
import { useWorkspaceController } from "./components/workspace/useWorkspace";
import { AboutDialog } from "./components/AboutDialog";
import { useProjectConfirmation } from "./components/ProjectConfirmation";
import { AlertDialog, DifficultyDialog, WelcomeScreen } from "./components/ProjectStart";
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
} from "./store/playbackPositionStore";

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
  file?: File;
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

export default function App() {
  const store = useEditorStore(useShallow((state) => ({
    activeDifficulty: state.activeDifficulty,
    addDifficulty: state.addDifficulty,
    alert: state.alert,
    bundle: state.bundle,
    createImportedProject: state.createImportedProject,
    createProject: state.createProject,
    dirty: state.dirty,
    dismissAlert: state.dismissAlert,
    hitSoundVolume: state.hitSoundVolume,
    metronomeEnabled: state.metronomeEnabled,
    metronomeVolume: state.metronomeVolume,
    loadProject: state.loadProject,
    loopEnabled: state.loopEnabled,
    loopRange: state.loopRange,
    markSaved: state.markSaved,
    noteEditGesture: state.noteEditGesture,
    playbackRate: state.playbackRate,
    playing: state.playing,
    projectPath: state.projectPath,
    removeDifficulty: state.removeDifficulty,
    restoreAutosave: state.restoreAutosave,
    setLoopRange: state.setLoopRange,
    setPlaying: state.setPlaying,
    setStatusMessage: state.setStatusMessage,
    showAlert: state.showAlert,
  })));
  const chart = activeChart(store);
  const [audio, setAudio] = useState<AudioUiState>(emptyAudioState);
  const [jacket, setJacket] = useState<JacketUiState>({});
  const [difficultyDialog, setDifficultyDialog] = useState<"create" | "add" | "native" | undefined>();
  const [nativeImport, setNativeImport] = useState<{ chart: ChartV1; title: string; warnings: string[] }>();
  const [appDataReady, setAppDataReady] = useState(false);
  const [playtest, setPlaytest] = useState<PracticeSource>();
  const [devices, setDevices] = useState<PlaytestPreferences>();
  const panelScroll = useRef(new Map<string, number>());
  const [aboutOpen, setAboutOpen] = useState(false);
  const workspace = useWorkspaceController();
  const { loadLayout, resetSession, preferences, timelineCollapsed } = workspace;
  const [previewSessionActive, setPreviewSessionActive] = useState(false);
  const [playbackPending, setPlaybackPending] = useState(false);
  const appDataInitializationRef = useRef(0);
  const audioRef = useRef(audio);
  const jacketRef = useRef(jacket);
  const assetLoadGenerationRef = useRef<Record<ProjectAssetKind, number>>({ audio: 0, jacket: 0 });
  const projectSessionEpochRef = useRef(0);
  const projectLoadGenerationRef = useRef(0);
  const nativeImportGenerationRef = useRef(0);
  const projectCreationPendingRef = useRef(false);
  const sourceLoads = useRef(new Set<Promise<void>>());
  const playRequest = useRef(0);
  const writeQueueRef = useRef(new SerialTaskQueue());
  const pendingAutosave = useRef<(() => void) | undefined>(undefined);
  const playbackToggleGenerationRef = useRef(0);
  const playbackStartPendingRef = useRef(false);
  const previewSessionRef = useRef<PreviewSession | undefined>(undefined);
  const previewSessionTokenRef = useRef(0);
  const { ask, dialog: projectConfirmation } = useProjectConfirmation();

  const confirmProject = useCallback(async (question: Parameters<typeof ask>[0]) => {
    // An F9 waiting on a file read must not take over after a modal was
    // shown. An answer applies only to the exact document shown at the time.
    ++playRequest.current;
    const epoch = projectSessionEpochRef.current;
    const before = useEditorStore.getState();
    if (await ask(question) !== true) return false;
    const current = useEditorStore.getState();
    return epoch === projectSessionEpochRef.current && before.bundle === current.bundle &&
      before.activeDifficulty === current.activeDifficulty;
  }, [ask]);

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
    setPlaytest(undefined);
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
    resetSession();
    return epoch;
  }, [finishPreview, resetSession, updateAudio, updateJacket]);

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

  // A chart and its decoded buffer must be captured together. File parsing
  // may still be in flight when the player clicks the toolbar or presses F9.
  const trackSource = (load: Promise<void>) => {
    sourceLoads.current.add(load);
    const done = () => sourceLoads.current.delete(load);
    void load.then(done, done);
    return load;
  };
  const enterPlaytest = useCallback(async () => {
    const request = ++playRequest.current;
    if (sourceLoads.current.size) {
      const before = useEditorStore.getState();
      const epoch = projectSessionEpochRef.current;
      before.setStatusMessage("准备试玩，正在等待工程资源载入…");
      while (sourceLoads.current.size) await Promise.allSettled(sourceLoads.current);
      if (request !== playRequest.current || epoch !== projectSessionEpochRef.current ||
          useEditorStore.getState().activeDifficulty !== before.activeDifficulty || document.querySelector("dialog[open]")) return;
    }
    const state = useEditorStore.getState();
    const current = activeChart(state);
    if (!state.bundle || !current || state.alert || state.noteEditGesture || document.querySelector("dialog[open]")) return;
    const positionUs = previewSessionRef.current?.originUs ?? (audioTransport.isPlaying()
      ? audioTransport.currentTimeUs() : playbackPositionUs());
    pauseForEditorInteraction();
    // Serialize the editor's pending recovery snapshot before starting a timed run.
    // No extra autosave is scheduled on retry, completion or return to the editor.
    pendingAutosave.current?.();
    panelScroll.current.clear();
    for (const name of [".tool-palette", ".inspector-panel", ".timeline-timing-tools"]) {
      const element = document.querySelector(name);
      if (element) panelScroll.current.set(name, element.scrollTop);
    }
    setPlaytest({
      chart: structuredClone(current), positionUs, title: state.bundle.manifest.metadata.title,
      artist: state.bundle.manifest.metadata.artist,
      jacket: jacketRef.current.name === state.bundle.manifest.assets.jacket ? jacketRef.current.file : undefined,
      durationUs: audioTransport.durationUs(), missingAudio: !!audioRef.current.missing,
      chartSpeed: state.trackSpeed, rate: state.playbackRate,
      selection: selectedRange(current, state.selectedIds, state.timeRangeStartUs, state.timeRangeEndUs,
        state.skyAreaSegmentScopeId ? state.activeSkyAreaSegmentId : undefined),
      loop: state.loopRange && { ...state.loopRange },
    });
  }, [pauseForEditorInteraction]);

  const exitPlaytest = (target?: Target) => {
    if (!playtest) return;
    const state = useEditorStore.getState();
    const timeUs = target?.timeUs ?? playtest.positionUs;
    audioTransport.seek(timeUs);
    // An imported chart can extend past its audio file.
    setPlaybackPositionUs(timeUs);
    if (target) {
      state.setTool("select");
      state.clearTimeRangeSelection();
      if (target.family === "sky") state.selectSkyAreaSegment(target.noteId, target.span.segment.id);
      else state.setSelection([target.noteId]);
      state.setTimelineView({ startUs: timeUs - 2_000_000, endUs: timeUs + 4_000_000 });
      state.setStatusMessage("已定位试玩记录，可按 F9 再次练习");
    }
    setPlaytest(undefined);
    if (!target) requestAnimationFrame(() => {
      for (const [name, top] of panelScroll.current) {
        const element = document.querySelector(name);
        if (element) element.scrollTop = top;
      }
    });
  };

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
        const state = useEditorStore.getState();
        if (state.bundle && state.dirty && !await confirmProject({
          title: "打开其他工程", message: "当前工程有未保存修改，仍要打开其他工程吗？", action: "继续打开",
        })) return;
        if (requestGeneration !== projectLoadGenerationRef.current) return;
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
            updateJacket({ name: jacketPath, file: asset.file, sourcePath: asset.sourcePath });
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
  }, [beginProjectSession, confirmProject, loadAudio, store, updateAudio, updateJacket]);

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
          const accepted = await confirmProject({
            title: "替换同名资源", message: `工程目录中已有 ${relativePath}，是否用新文件原子替换？`, action: "替换文件",
          });
          if (!importIsCurrent()) return;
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
        updateJacket({ name: relativePath, file, sourcePath, allowOverwrite });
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
          updateJacket({ name: relativePath, file, sourcePath: storedPath, allowOverwrite: false, missing: false });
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
  }, [clearRecoveryData, confirmProject, pauseForEditorInteraction, updateAudio, updateJacket]);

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
      const generation = nativeImportGenerationRef.current;
      const parsed = parseNativeChart(source.text, "forbidden");
      const state = useEditorStore.getState();
      if (state.bundle && state.dirty && !await confirmProject({
        title: "导入原生谱面", message: "当前工程有未保存修改，仍要导入并创建新工程吗？", action: "继续导入",
      })) return;
      if (generation !== nativeImportGenerationRef.current) return;
      ++playRequest.current;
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
  }, [confirmProject, store]);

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
      if (state.bundle && state.dirty && !await confirmProject({
        title: "导入便携工程", message: "当前工程有未保存修改，仍要导入便携工程吗？", action: "继续导入",
      })) {
        state.setStatusMessage("已取消导入便携工程");
        return;
      }
      if (requestGeneration !== projectLoadGenerationRef.current) return;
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
      const reason = error instanceof Error ? error.message : String(error);
      const message = "请选择完整的便携工程 JSON 文件。如果文件是 .spc 谱面，请使用「导入原生谱面」。";
      useEditorStore.getState().setStatusMessage("工程文件无效，请检查便携工程文件");
      useEditorStore.getState().showAlert("工程文件无效", message, reason);
    }
  }, [beginProjectSession, confirmProject, updateAudio, updateJacket]);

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
    const flush = () => {
      if (pendingAutosave.current !== flush) return;
      pendingAutosave.current = undefined;
      window.clearTimeout(timer);
      if (useEditorStore.getState().bundle !== bundle || !useEditorStore.getState().dirty) return;
      void getAppDataRepository()
        .then((repository) => repository.writeAutosave(bundle))
        .catch((error) => console.warn("Unable to write autosave", error));
    };
    const timer = window.setTimeout(flush, 1_000);
    pendingAutosave.current = flush;
    return () => {
      if (pendingAutosave.current === flush) pendingAutosave.current = undefined;
      window.clearTimeout(timer);
    };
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
          setDevices(preferences.playtest);
          if (preferences.layout) loadLayout(preferences.layout);
        }
        const autosave = await repository.readAutosave();
        if (!isCurrent()) return;
        if (migration.warning) {
          useEditorStore.getState().setStatusMessage(`旧设置迁移失败，原数据已保留：${migration.warning}`);
        }
        if (autosave && !useEditorStore.getState().bundle && !document.querySelector("dialog[open]") &&
            await confirmProject({
              title: "恢复未保存的工程", action: "载入恢复数据", recovery: true,
              message: `检测到上次未正式保存的恢复数据，是否载入？\n${autosave.manifest.metadata.title || "未命名工程"}`,
            }) && isCurrent()) {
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
  }, [beginProjectSession, confirmProject, loadLayout]);

  useEffect(() => {
    if (!appDataReady) return;
    const timer = window.setTimeout(() => {
      void getAppDataRepository()
        .then((repository) => repository.writePreferences({
          schemaVersion: PREFERENCES_SCHEMA_VERSION,
          hitSoundVolume: store.hitSoundVolume,
          metronomeVolume: store.metronomeVolume,
          layout: { ...preferences, timelineCollapsed },
          playtest: devices,
        }))
        .catch((error) => console.warn("Unable to save application preferences", error));
    }, 300);
    return () => window.clearTimeout(timer);
  }, [appDataReady, store.hitSoundVolume, store.metronomeVolume, preferences, timelineCollapsed, devices]);

  const requestNewProject = useCallback(async () => {
    if (!store.bundle || !store.dirty || await confirmProject({
      title: "新建工程", message: "当前工程有未保存更改，仍要新建吗？", action: "继续新建",
    })) {
      setNativeImport(undefined);
      setDifficultyDialog("create");
    }
  }, [confirmProject, store.bundle, store.dirty]);

  const requestRemoveDifficulty = useCallback(async () => {
    if (!chart || !store.activeDifficulty) return;
    const description = `${store.activeDifficulty.toUpperCase()}${chart.level ? `（定数 ${chart.level}）` : ""}`;
    if (await confirmProject({
      title: "移除当前难度", action: "移除难度",
      message: `确定移除 ${description}？\n该谱包含 ${chart.notes.length} 个音符和 ${chart.events.length} 个控制事件。`,
    })) {
      store.removeDifficulty(store.activeDifficulty);
    }
  }, [chart, confirmProject, store]);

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
      setDifficultyDialog(undefined);
    } catch (error) {
      if (requestGeneration !== projectLoadGenerationRef.current) return;
      const message = error instanceof Error ? error.message : String(error);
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

  const desktopRuntime = isTauriRuntime();
  const project = {
    desktopRuntime,
    onNew: requestNewProject,
    onOpen: () => trackSource(doOpen()),
    onPortableProject: (file: File) => trackSource(loadPortable(file)),
    onNativeChartFile: (file: File) => trackSource(importNativeFile(file)),
    onDesktopNativeChart: () => trackSource(pickDesktopNativeChart()),
  };
  const onAbout = () => setAboutOpen(true);

  return (
    <>
      {playtest ? (
        <PlaytestWorkspace source={playtest} preferences={devices ?? DEFAULT_PLAYTEST} interrupted={!!store.alert}
          onPreferences={setDevices} onExit={exitPlaytest} />
      ) : chart && store.bundle && store.activeDifficulty ? (
        <EditorWorkspace
          workspace={workspace}
          chart={chart}
          audio={audio}
          onScrubStart={pauseForEditorInteraction}
          toolbar={{
            project,
            resources: {
              audioName: audio.name,
              jacketName: jacket.name,
              audioMissing: audio.missing,
              jacketMissing: jacket.missing,
              desktopRuntime,
              onAudioFile: (file) => trackSource(importProjectAsset("audio", file)),
              onJacketFile: (file) => trackSource(importProjectAsset("jacket", file)),
              onDesktopAudio: () => trackSource(pickDesktopAudio()),
              onDesktopJacket: () => trackSource(pickDesktopJacket()),
            },
            onAddDifficulty: () => setDifficultyDialog("add"),
            onRemoveDifficulty: requestRemoveDifficulty,
            onSave: doSave,
            onTogglePlayback: togglePlayback,
            previewSessionActive,
            previewDisabled: store.playing || playbackPending || audioTransport.isPlaying(),
            playbackPending,
            onPreviewPressStart: beginPreviewPress,
            onPreviewPressEnd: () => { finishPreview(); },
            onPreviewPressCancel: () => { finishPreview(); },
            onSeek: seekTo,
            onPlaytest: enterPlaytest,
            onAbout,
          }}
        />
      ) : (
        <WelcomeScreen {...project} onAbout={onAbout} />
      )}
      {difficultyDialog && (
        <DifficultyDialog
          key={difficultyDialog}
          mode={difficultyDialog}
          difficulties={dialogDifficulties}
          desktopRuntime={desktopRuntime}
          initialProjectName={nativeImport?.title}
          onCancel={() => setDifficultyDialog(undefined)}
          onSubmit={submitDifficulty}
        />
      )}
      {projectConfirmation}
      {store.alert && <AlertDialog {...store.alert} onClose={store.dismissAlert} />}
      <AboutDialog desktopRuntime={desktopRuntime} open={aboutOpen} onClose={() => setAboutOpen(false)} />
    </>
  );
}
