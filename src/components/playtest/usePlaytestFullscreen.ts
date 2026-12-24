import { useEffect, useRef, useState } from "react";
import { isTauriRuntime } from "../../persistence/projectPersistence";

interface DisplayMode {
  read: () => Promise<boolean>;
  apply: (value: boolean) => Promise<void>;
}

/** The native shell must change the host window as well as its WebView. */
async function desktopDisplay(): Promise<DisplayMode> {
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const host = getCurrentWindow();
  return { read: () => host.isFullscreen(), apply: (value) => host.setFullscreen(value) };
}

export function usePlaytestFullscreen(controlsOpen: boolean) {
  const [active, setActive] = useState(false);
  const [available, setAvailable] = useState(false);
  const [problem, setProblem] = useState("");
  const toggle = useRef(() => {});
  useEffect(() => {
    let disposed = false;
    let pending = false;
    let current = false;
    let original = false;
    const native = isTauriRuntime();
    const update = (value: boolean) => {
      current = value;
      if (!disposed) setActive(value);
    };
    const changed = () => update(Boolean(document.fullscreenElement));
    const issue = (error: unknown) => {
      if (disposed) console.warn("Could not restore playtest window", error);
      else setProblem("无法切换全屏。" + String(error));
    };
    let display: DisplayMode | undefined;
    const restore = () => {
      // Never dismiss the user's existing browser fullscreen element.
      if (!display || pending || current === original || (!native && original)) return;
      void display.apply(original).catch(issue);
    };
    async function init() {
      if (!native && !document.fullscreenEnabled) return;
      display = native ? await desktopDisplay() : {
        read: async () => !!document.fullscreenElement,
        apply: (value) => value ? document.documentElement.requestFullscreen() : document.exitFullscreen(),
      };
      original = await display.read();
      if (disposed || (!native && original)) return;
      update(original);
      if (!native) document.addEventListener("fullscreenchange", changed);
      setAvailable(true);
      toggle.current = () => {
        if (!display || disposed || pending) return;
        pending = true;
        setProblem("");
        // Call from the click / F11 dispatch while user activation is still valid.
        const host = display;
        void host.apply(!current).then(host.read).then(update).catch(issue).finally(() => {
          pending = false;
          if (disposed) restore();
        });
      };
    }
    void init().catch(issue);
    return () => {
      disposed = true;
      document.removeEventListener("fullscreenchange", changed);
      toggle.current = () => {};
      restore();
    };
  }, []);

  useEffect(() => {
    if (!available || controlsOpen) return;
    const key = (e: KeyboardEvent) => {
      if (e.code !== "F11" || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
      e.preventDefault();
      if (!e.repeat) toggle.current();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [available, controlsOpen]);

  return { available, active, problem, toggle: () => toggle.current() };
}
