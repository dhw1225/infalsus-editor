import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DIFFICULTIES, TimingMap, type Difficulty } from "./core";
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
  parsePortableProject,
  readDesktopProjectAudio,
  readAutosave,
  saveProject,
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
  const [difficultyDialog, setDifficultyDialog] = useState<"create" | "add" | undefined>();
  const visualClockRef = useRef({ startedAt: 0, chartUs: 0 });
  const restoredRef = useRef(false);
  const timing = useMemo(() => chart ? new TimingMap(chart) : undefined, [chart]);

  const seekTo = useCallback((timeUs: number) => {
    const targetUs = Math.round(timeUs);
    if (audioTransport.hasAudio()) audioTransport.seek(targetUs);
    visualClockRef.current = { startedAt: performance.now(), chartUs: targetUs };
    store.setCurrentTimeUs(targetUs);
  }, [store]);

  const pauseForTimelineScrub = useCallback(() => {
    if (!store.playing) return;
    const pausedAt = audioTransport.hasAudio()
      ? audioTransport.pause()
      : store.currentTimeUs;
    visualClockRef.current = { startedAt: performance.now(), chartUs: pausedAt };
    store.setCurrentTimeUs(pausedAt);
    store.setPlaying(false);
  }, [store]);

  const loadAudio = useCallback(async (file: File, sourcePath?: string, updateProject = true) => {
    try {
      store.setStatusMessage("正在解码音频…");
      const result = await audioTransport.load(file);
      setAudio({ ...result, sourcePath });
      if (updateProject) {
        const safeName = file.name.replace(/[\\/]/g, "-");
        store.execute("设置工程音频", (draft) => { draft.manifest.assets.audio = `assets/${safeName}`; });
      }
      store.setCurrentTimeUs(0);
      store.setStatusMessage(`音频已载入：${file.name}`);
    } catch (error) {
      store.setStatusMessage(`音频载入失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }, [store]);

  const togglePlayback = useCallback(() => {
    if (store.playing) {
      const pausedAt = audioTransport.hasAudio()
        ? audioTransport.pause()
        : store.currentTimeUs;
      store.setCurrentTimeUs(pausedAt);
      store.setPlaying(false);
      return;
    }
    visualClockRef.current = { startedAt: performance.now(), chartUs: store.currentTimeUs };
    if (audioTransport.hasAudio()) void audioTransport.play(store.currentTimeUs);
    store.setPlaying(true);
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

  const loadPortable = useCallback(async (file: File) => {
    try {
      audioTransport.unload();
      setAudio({ durationUs: 0, waveform: [] });
      store.loadProject(await parsePortableProject(file));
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
    if (store.playing && !audioTransport.hasAudio()) {
      visualClockRef.current = { startedAt: performance.now(), chartUs: store.currentTimeUs };
    }
  }, [store.playbackRate]);

  useEffect(() => audioTransport.onEnded(() => {
    useEditorStore.getState().setPlaying(false);
    useEditorStore.getState().setCurrentTimeUs(audioTransport.durationUs());
  }), []);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      const state = useEditorStore.getState();
      if (state.playing) {
        const currentUs = audioTransport.hasAudio()
          ? audioTransport.currentTimeUs()
          : visualClockRef.current.chartUs + (performance.now() - visualClockRef.current.startedAt) * 1_000 * state.playbackRate;
        state.setCurrentTimeUs(currentUs);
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
    }
    setDifficultyDialog(undefined);
  }, [difficultyDialog, store]);

  const dialogDifficulties = difficultyDialog === "add" && store.bundle
    ? DIFFICULTIES.filter((difficulty) => !store.bundle?.charts[difficulty])
    : DIFFICULTIES;

  if (!store.bundle || !store.activeDifficulty || !chart || !timing) {
    return (
      <>
        <WelcomeScreen
          desktopRuntime={isTauriRuntime()}
          onNew={() => setDifficultyDialog("create")}
          onOpen={doOpen}
          onPortableProject={loadPortable}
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
