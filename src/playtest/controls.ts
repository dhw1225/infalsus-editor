import { automatic, type PlayInput, type PrimeInput } from "../core/playtest";
import { recordPerformance } from "../performance/performanceProbe";
import { eventPerformanceMs } from "./clock";
import { coalesced, PointerSampler, type PointerBounds } from "./pointer";
import type { PlaytestPreferences } from "./preferences";

interface ControlActions {
  /** null updates held controls during a frozen resume. undefined discards stale input. */
  timestamp: (atMs: number) => number | null | undefined;
  push: (event: PlayInput, receivedAtMs: number) => void;
  /** Visual sample, once per accepted DOM batch. Never advances judgement. */
  cursor?: (x: number) => void;
  pause: (reason: string) => void;
  retry: () => void;
  stopAfterRound: () => void;
  change: () => void;
  bounds: () => PointerBounds;
}

// Retry can attach a second runner to the same element while an asynchronous
// request from the previous run is still waiting on the browser.
const lockOwners = new WeakMap<HTMLElement, AbortSignal>();

interface ResumeState {
  keys: Set<string>;
  x: number;
  /** Don't let late count-in samples overwrite physical controls used since resuming. */
  freshKeys: Set<string>;
  moved: boolean;
}

/** One owner for keyboard, focus and pointer capture during a round. */
export class PlayControls {
  private readonly lanes = new Map<string, number>();
  private readonly pressed = new Set<string>();
  private readonly sampler: PointerSampler;
  private resume?: ResumeState;
  private abort?: AbortController;
  private attachedAt = 0;
  private receivedRaw = false;
  private rawThroughMs = -Infinity;
  private rawBatchMs = -Infinity;
  private promiseLock = false;
  private unadjusted = false;
  private rawUsed = false;
  private moveUsed = false;
  private relativeUsed = false;
  private absoluteUsed = false;
  private activeLock = false;
  private fallback = false;

  constructor(
    readonly host: HTMLElement,
    readonly prefs: PlaytestPreferences,
    readonly replaying: boolean,
    readonly actions: ControlActions,
  ) {
    this.sampler = new PointerSampler(prefs.sensitivity);
    prefs.bindings.forEach((keys, lane) => keys.forEach((code) => this.lanes.set(code, lane)));
  }

  get source() {
    if (this.replaying) return "回放";
    if (automatic(this.prefs.mode, "sky")) return "自动";
    if (this.rawUsed) return this.moveUsed ? "pointerrawupdate + pointermove" : "pointerrawupdate";
    return this.moveUsed ? "pointermove" : "未采样";
  }

  get recordedPointerMode() {
    if (this.relativeUsed && this.absoluteUsed) return "relative + absolute";
    if (this.relativeUsed) return "relative";
    return this.absoluteUsed || this.fallback ? "absolute" : this.prefs.pointerMode;
  }
  get locked() { return this.activeLock; }
  get rawLock() { return this.activeLock && this.unadjusted; }
  get absoluteFallback() { return this.fallback; }
  get rawX() { return this.sampler.rawX; }
  get x() { return this.sampler.x; }
  get heldMask() {
    let mask = 0;
    for (const code of this.pressed) mask |= 1 << this.lanes.get(code)!;
    return mask;
  }

  prime(timeUs: number): PrimeInput {
    const keys = Array.from(this.resume?.keys ?? this.pressed, (code) => ({ code, lane: this.lanes.get(code)! }));
    const x = this.resume?.x ?? this.x;
    // Resume from a point on the playable track. Do not carry a swipe or
    // out-of-bounds travel through a pause.
    if (!this.resume?.moved) this.sampler.reset(x);
    return { kind: "prime", timeUs, keys, x };
  }

  private press = (event: KeyboardEvent) => {
    const down = event.type === "keydown";
    const { code } = event;
    if (down && (event.ctrlKey || event.altKey || event.metaKey)) {
      if ((event.ctrlKey || event.metaKey) && ["KeyS", "KeyZ", "KeyY", "KeyO"].includes(code)) event.preventDefault();
      return;
    }
    if (code === "Escape" || code === "F8" || code === "F9" || code === "F10") {
      event.preventDefault();
      if (!down || event.repeat) return;
      if (eventPerformanceMs(event.timeStamp, performance.now(), performance.timeOrigin) < this.attachedAt) return;
      if (code === "Escape") this.actions.pause("已暂停");
      if (code === "F8") this.actions.stopAfterRound();
      if (code === "F9") this.actions.retry();
      return;
    }
    const lane = this.lanes.get(code);
    if (lane === undefined || (down && event.isComposing)) return;
    event.preventDefault();
    if (event.repeat || this.replaying || automatic(this.prefs.mode, "tap") || this.pressed.has(code) === down) return;
    const now = performance.now();
    const stamp = eventPerformanceMs(event.timeStamp, now, performance.timeOrigin);
    if (stamp < this.attachedAt) return;
    const timeUs = this.actions.timestamp(stamp);
    if (timeUs === undefined || (timeUs === null && this.resume?.freshKeys.has(code))) return;
    if (down) this.pressed.add(code);
    else this.pressed.delete(code);
    if (timeUs !== null) {
      this.resume?.freshKeys.add(code);
      this.actions.push({ kind: down ? "down" : "up", code, lane, timeUs }, now);
    } else if (down) this.resume?.keys.add(code);
    else this.resume?.keys.delete(code);
    recordPerformance("playtest-key-ms", performance.now() - now);
  };

  private pointer = (event: PointerEvent) => {
    if (event.pointerType !== "mouse" || this.replaying || automatic(this.prefs.mode, "sky")) return;
    if (this.prefs.pointerMode === "relative" && !this.fallback && !this.activeLock) return;
    const raw = event.type === "pointerrawupdate";
    const now = performance.now();
    const at = eventPerformanceMs(event.timeStamp, now, performance.timeOrigin);
    if (at < this.attachedAt) return;
    // A pointermove normally repeats the raw samples. A switch to move-only
    // delivery can also append new samples to that batch. Keep the new tail.
    const samples = coalesced(event);
    // A delayed outer event can be newer than its last hardware sample.
    // Compare aggregate to aggregate, individual samples to individual samples.
    const covered = raw ? -Infinity : samples[0] === event ? this.rawBatchMs : this.rawThroughMs;
    if (!raw) this.rawBatchMs = this.rawThroughMs = -Infinity;
    // On entering pointer lock Chromium can emit a zero-distance first raw
    // packet while the corresponding pointermove carries a real displacement.
    if (raw && !this.receivedRaw && this.activeLock && !samples.some((s) => s.movementX)) return;
    const bounds = this.actions.bounds();
    const before = this.x;
    for (const sample of samples) {
      const stamp = eventPerformanceMs(sample.timeStamp, now, performance.timeOrigin);
      if (stamp < this.attachedAt || stamp <= covered) continue;
      const timeUs = this.actions.timestamp(stamp);
      if (timeUs === undefined || (timeUs === null && this.resume?.moved)) continue;
      const motion = this.sampler.sample(sample, timeUs ?? 0, Math.round(stamp * 1_000), this.activeLock, bounds);
      if (!motion) continue;
      if (raw) {
        this.receivedRaw = true;
        this.rawThroughMs = Math.max(this.rawThroughMs, stamp);
        this.rawBatchMs = Math.max(this.rawBatchMs, at, stamp);
      }
      if (timeUs !== null) {
        if (this.resume) this.resume.moved = true;
        if (raw) this.rawUsed = true;
        else this.moveUsed = true;
        if (this.activeLock) this.relativeUsed = true;
        else this.absoluteUsed = true;
        this.actions.push(motion, now);
      } else if (this.resume) this.resume.x = motion.x;
    }
    if (this.abort && before !== this.x) this.actions.cursor?.(this.x);
    recordPerformance("playtest-pointer-batch-ms", performance.now() - now);
  };

  private lockChanged = () => {
    const wasLocked = this.activeLock;
    this.activeLock = document.pointerLockElement === this.host;
    if (this.activeLock) this.fallback = false;
    if (wasLocked && !this.activeLock) this.actions.pause("鼠标已释放");
    else this.actions.change();
  };

  private lockError = () => {
    if (!this.abort || this.activeLock || this.fallback) return;
    this.fallback = true;
    this.actions.change();
  };

  private requestLock(signal: AbortSignal, unadjusted: boolean) {
    const rejected = (error: unknown) => {
      if (signal.aborted) return;
      // DOMException need not share this realm's Error prototype.
      const name = error && typeof error === "object" && "name" in error ? error.name : undefined;
      if (unadjusted && (name === "TypeError" || name === "NotSupportedError")) {
        this.requestLock(signal, false);
      } else this.lockError();
    };
    try {
      const request = unadjusted ? this.host.requestPointerLock({ unadjustedMovement: true })
        : this.host.requestPointerLock();
      // Legacy implementations return void and communicate only via events.
      this.promiseLock = !!request;
      this.unadjusted = unadjusted && this.promiseLock;
      void request?.then(() => {
        if (signal.aborted && !lockOwners.has(this.host) && document.pointerLockElement === this.host) {
          document.exitPointerLock();
        }
      }, rejected);
    } catch (error) {
      rejected(error);
    }
  }

  reset(x?: number) {
    this.sampler.reset(x);
    this.resume = x === undefined ? undefined : { keys: new Set(), x, freshKeys: new Set(), moved: false };
    this.pressed.clear();
    this.rawBatchMs = this.rawThroughMs = -Infinity;
    this.receivedRaw = false;
    // A resume supplies the previous cursor position and keeps diagnostics
    // for the entire round. A retry or loop starts a fresh sample history.
    if (x === undefined) {
      this.rawUsed = this.moveUsed = false;
      this.relativeUsed = this.absoluteUsed = false;
    }
    this.attachedAt = performance.now();
  }

  attach(x?: number) {
    this.reset(x);
    if (this.abort) return;
    this.unadjusted = this.promiseLock = false;
    this.fallback = false;
    this.abort = new AbortController();
    const { signal } = this.abort;
    this.host.focus({ preventScroll: true });
    window.addEventListener("keydown", this.press, { capture: true, signal });
    window.addEventListener("keyup", this.press, { capture: true, signal });
    window.addEventListener("blur", () => this.actions.pause("窗口失去焦点"), { signal });
    window.addEventListener("pagehide", () => this.actions.pause("窗口已隐藏"), { signal });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) this.actions.pause("窗口已隐藏");
    }, { signal });
    if (this.replaying || automatic(this.prefs.mode, "sky")) return;
    const opts = { capture: true, passive: true, signal };
    window.addEventListener("pointerrawupdate", this.pointer as EventListener, opts);
    window.addEventListener("pointermove", this.pointer, opts);
    window.addEventListener("pointercancel", (event) => {
      if (event.pointerType === "mouse" &&
        eventPerformanceMs(event.timeStamp, performance.now(), performance.timeOrigin) >= this.attachedAt) {
        this.actions.pause("鼠标输入已取消");
      }
    }, opts);
    if (this.prefs.pointerMode !== "relative") return;
    lockOwners.set(this.host, signal);
    document.addEventListener("pointerlockchange", this.lockChanged, { signal });
    document.addEventListener("pointerlockerror", () => {
      // Promises can reject *and* fire this event, even after a successful
      // retry without unadjustedMovement. Only handle the failure once.
      if (!this.promiseLock) this.lockError();
    }, { signal });
    // Keep the request in the original user gesture. Browsers can reject
    // after Escape or when an embedded WebView disallows pointer lock.
    if (document.pointerLockElement === this.host) this.activeLock = true;
    else if (typeof this.host.requestPointerLock === "function") this.requestLock(signal, this.prefs.unadjustedMovement);
    else this.lockError();
  }

  detach() {
    const owned = !!this.abort && lockOwners.get(this.host) === this.abort.signal;
    if (owned) lockOwners.delete(this.host);
    this.abort?.abort();
    this.abort = undefined;
    this.resume = undefined;
    this.pressed.clear();
    this.activeLock = false;
    if (owned && document.pointerLockElement === this.host) document.exitPointerLock();
  }
}
