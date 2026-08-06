import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  chartHitSoundEvents,
  createProjectFromNativeChart,
  DIFFICULTIES,
  parseNativeChart,
  titleFromNativeFileName,
  TimingMap,
  type ChartV1,
  type Difficulty,
} from "./core";
import { audioTransport } from "./audio/AudioTransport";
import { Inspector } from "./components/Inspector";
import { PerspectiveEditor } from "./components/PerspectiveEditor";
import { AlertDialog, DifficultyDialog, WelcomeScreen } from "./components/ProjectStart";
import { TimelineScrubber } from "./components/TimelineScrubber";
import { Toolbar } from "./components/Toolbar";
import { ToolPalette } from "./components/ToolPalette";
import {
  clearAutosave,
  isTauriRuntime,
  openDesktopProject,
  openDesktopAudio,
  openDesktopNativeChart,
  parsePortableProjectWithWarnings,
  readNativeChartFile,
  readDesktopProjectAudio,
  readAutosave,
  saveProject,
  type NativeChartSource,
  writeAutosave,
} from "./persistence/projectPersistence";
import { activeChart, useEditorStore } from "./store/editorStore";

interface AudioUiState {
  name?: string;
  durationUs: number;
  waveform: number[];
  sourcePath?: string;
}

export default function App() {
  const store = useEditorStore();
  const chart = activeChart(store);
  const [audio, setAudio] = useState<AudioUiState>({ durationUs: 0, waveform: [] });
  const [difficultyDialog, setDifficultyDialog] = useState<"create" | "add" | "native" | undefined>();
  const [nativeImport, setNativeImport] = useState<{ chart: ChartV1; title: string; warnings: string[] }>();
  const restoredRef = useRef(false);
  const timing = useMemo(() => chart ? new TimingMap(chart) : undefined, [chart]);

  const seekTo = useCallback((timeUs: number) => {
    const targetUs = Math.round(timeUs);
    audioTransport.seek(targetUs);
    store.setCurrentTimeUs(targetUs);
  }, [store]);

  const pauseForTimelineScrub = useCallback(() => {
    if (!store.playing) return;
    const pausedAt = audioTransport.pause();
    store.setCurrentTimeUs(pausedAt);
    store.setPlaying(false);
  }, [store]);

  const loadAudio = useCallback(async (file: File, sourcePath?: string, updateProject = true) => {
    try {
      store.setStatusMessage("正在解码音频…");
      const result = await audioTransport.load(file);
      setAudio({ ...result, sourcePath });
      store.setPlaying(false);
      if (updateProject) {
        const safeName = file.name.replace(/[\\/]/g, "-");
        store.execute("设置工程音频", (draft) => { draft.manifest.assets.audio = safeName; });
      }
      store.setCurrentTimeUs(0);
      store.setStatusMessage(`音频已载入：${file.name}`);
    } catch (error) {
      store.setStatusMessage(`音频载入失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }, [store]);

  const togglePlayback = useCallback(async () => {
    if (store.playing) {
      const pausedAt = audioTransport.pause();
      store.setCurrentTimeUs(pausedAt);
      store.setPlaying(false);
      return;
    }
    try {
      await audioTransport.play(store.currentTimeUs);
      if (audioTransport.isPlaying()) store.setPlaying(true);
    } catch (error) {
      store.setStatusMessage(`无法启动音频预览：${error instanceof Error ? error.message : String(error)}`);
    }
  }, [store]);

  const doSave = useCallback(async () => {
    if (!store.bundle) return;
    try {
      store.setStatusMessage("正在保存…");
      const result = await saveProject(store.bundle, store.projectPath, audio.sourcePath);
      if (!result) {
        store.setStatusMessage("已取消保存");
        return;
      }
      store.markSaved(result.path);
      clearAutosave();
      if (result.warnings.length > 0) {
        store.setStatusMessage(`工程已保存；${result.warnings.join("；")}`);
      }
    } catch (error) {
      store.setStatusMessage(`保存失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }, [audio.sourcePath, store]);

  const doOpen = useCallback(async () => {
    try {
      const result = await openDesktopProject();
      if (result) {
        audioTransport.unload();
        setAudio({ durationUs: 0, waveform: [] });
        store.loadProject(result.bundle, result.path);
        if (result.warnings.length > 0) {
          store.setStatusMessage(`工程已打开，发现 ${result.warnings.length} 条原生谱面警告`);
        }
        const audioPath = result.bundle.manifest.assets.audio;
        if (audioPath) {
          const asset = await readDesktopProjectAudio(result.path, audioPath);
          if (asset) await loadAudio(asset.file, asset.sourcePath, false);
        } else {
          setAudio({ durationUs: 0, waveform: [] });
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      store.setStatusMessage(`打开失败：${message}`);
      store.showAlert("无法打开工程", message);
    }
  }, [loadAudio, store]);

  const pickDesktopAudio = useCallback(async () => {
    try {
      const asset = await openDesktopAudio();
      if (asset) await loadAudio(asset.file, asset.sourcePath);
    } catch (error) {
      store.setStatusMessage(`音频导入失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }, [loadAudio, store]);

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
      setAudio({ durationUs: 0, waveform: [] });
      const parsed = await parsePortableProjectWithWarnings(file);
      store.loadProject(parsed.bundle);
      if (parsed.warnings.length > 0) {
        store.setStatusMessage(`工程已打开，发现 ${parsed.warnings.length} 条原生谱面警告`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      store.setStatusMessage(`工程文件无效：${message}`);
      store.showAlert("工程文件无效", message);
    }
  }, [store]);

  useEffect(() => {
    if (store.bundle?.manifest.assets.audio) return;
    audioTransport.unload();
    setAudio({ durationUs: 0, waveform: [] });
  }, [store.bundle?.manifest.projectId, store.bundle?.manifest.assets.audio]);

  useEffect(() => {
    audioTransport.setPlaybackRate(store.playbackRate);
  }, [store.playbackRate]);

  useEffect(() => {
    audioTransport.setHitSoundVolume(store.hitSoundVolume);
  }, [store.hitSoundVolume]);

  useEffect(() => {
    audioTransport.setHitSoundEvents(chart ? chartHitSoundEvents(chart) : []);
  }, [chart]);

  useEffect(() => audioTransport.onEnded(() => {
    useEditorStore.getState().setPlaying(false);
    useEditorStore.getState().setCurrentTimeUs(audioTransport.durationUs());
  }), []);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      const state = useEditorStore.getState();
      if (state.playing) {
        state.setCurrentTimeUs(audioTransport.currentTimeUs());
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
      if (event.ctrlKey && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void doSave();
      } else if (event.ctrlKey && event.key.toLowerCase() === "z") {
        event.preventDefault();
        event.shiftKey ? store.redo() : store.undo();
      } else if (event.ctrlKey && event.key.toLowerCase() === "y") {
        event.preventDefault();
        store.redo();
      } else if (!editingText && (event.key === "Delete" || event.key === "Backspace")) {
        event.preventDefault();
        store.deleteSelected();
      } else if (!editingText && event.code === "Space") {
        event.preventDefault();
        togglePlayback();
      } else if (!editingText) {
        const shortcuts = ["tap", "hold", "flick-left", "flick-right", "field", "tempo", "scroll", "lane"] as const;
        const index = Number(event.key) - 1;
        if (index >= 0 && index < shortcuts.length) store.setTool(shortcuts[index]);
        if (event.key.toLowerCase() === "v") store.setTool("select");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [doSave, store, togglePlayback]);

  const requestNewProject = useCallback(() => {
    if (!store.bundle || !store.dirty || window.confirm("当前工程有未保存更改，仍要新建吗？")) {
      setNativeImport(undefined);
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

  const submitDifficulty = useCallback((difficulty: Difficulty, level: string) => {
    if (difficultyDialog === "create") {
      audioTransport.unload();
      setAudio({ durationUs: 0, waveform: [] });
      store.createProject(difficulty, level);
    } else if (difficultyDialog === "add") {
      store.addDifficulty(difficulty, level);
    } else if (difficultyDialog === "native" && nativeImport) {
      audioTransport.unload();
      setAudio({ durationUs: 0, waveform: [] });
      const bundle = createProjectFromNativeChart(nativeImport.chart, difficulty, level, nativeImport.title);
      store.createImportedProject(bundle);
      if (nativeImport.warnings.length > 0) {
        store.setStatusMessage(`原生谱面已导入，发现 ${nativeImport.warnings.length} 条警告`);
      }
    }
    setNativeImport(undefined);
    setDifficultyDialog(undefined);
  }, [difficultyDialog, nativeImport, store]);

  const dialogDifficulties = difficultyDialog === "add" && store.bundle
    ? DIFFICULTIES.filter((difficulty) => !store.bundle?.charts[difficulty])
    : DIFFICULTIES;

  if (!store.bundle || !store.activeDifficulty || !chart || !timing) {
    return (
      <>
        <WelcomeScreen
          desktopRuntime={isTauriRuntime()}
          onNew={() => { setNativeImport(undefined); setDifficultyDialog("create"); }}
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
            onCancel={() => setDifficultyDialog(undefined)}
            onSubmit={submitDifficulty}
          />
        )}
        {store.alert && <AlertDialog {...store.alert} onClose={store.dismissAlert} />}
      </>
    );
  }

  const beat = timing.beatAt(store.currentTimeUs);
  return (
    <>
      <div className="app-shell">
        <Toolbar
          audioName={audio.name}
          desktopRuntime={isTauriRuntime()}
          onAudioFile={loadAudio}
          onDesktopAudio={pickDesktopAudio}
          onPortableProject={loadPortable}
          onOpen={doOpen}
          onNew={requestNewProject}
          onAddDifficulty={() => setDifficultyDialog("add")}
          onRemoveDifficulty={requestRemoveDifficulty}
          onSave={doSave}
          onTogglePlayback={togglePlayback}
          onSeek={seekTo}
        />
        <main className="workspace">
          <ToolPalette />
          <section className={`editor-center ${audio.durationUs > 0 ? "with-timeline" : ""}`}>
            {audio.durationUs > 0 && (
              <TimelineScrubber
                currentTimeUs={store.currentTimeUs}
                durationUs={audio.durationUs}
                onScrubStart={pauseForTimelineScrub}
                onSeek={seekTo}
              />
            )}
            <PerspectiveEditor chart={chart} />
            <footer className="statusbar">
              <span className="status-dot" />
              <span>{store.statusMessage}</span>
              <span className="status-spacer" />
              <span>Beat {beat.toFixed(3)}</span>
              <span>{chart.notes.length} notes</span>
              <span>{chart.events.length} events</span>
            </footer>
          </section>
          <Inspector />
        </main>
      </div>
      {difficultyDialog && (
        <DifficultyDialog
          key={difficultyDialog}
          mode={difficultyDialog}
          difficulties={dialogDifficulties}
          onCancel={() => setDifficultyDialog(undefined)}
          onSubmit={submitDifficulty}
        />
      )}
      {store.alert && <AlertDialog {...store.alert} onClose={store.dismissAlert} />}
    </>
  );
}
