import {
  Fragment,
  Profiler,
  type ProfilerOnRenderCallback,
  type ReactNode,
} from "react";

export interface PerformanceMetric {
  count: number;
  totalDuration: number;
  maxDuration: number;
  durations: number[];
}

declare global {
  interface Window {
    __INFALSUS_PERFORMANCE__?: Record<string, PerformanceMetric>;
  }
}

const PERFORMANCE_ENABLED = import.meta.env.DEV
  && typeof window !== "undefined"
  && new URLSearchParams(window.location.search).get("profile") === "1";

export function recordPerformance(id: string, duration: number): void {
  if (!PERFORMANCE_ENABLED) return;
  const metrics = window.__INFALSUS_PERFORMANCE__ ??= {};
  const metric = metrics[id] ??= {
    count: 0,
    totalDuration: 0,
    maxDuration: 0,
    durations: [],
  };
  metric.count += 1;
  metric.totalDuration += duration;
  metric.maxDuration = Math.max(metric.maxDuration, duration);
  metric.durations.push(duration);
}

const onRender: ProfilerOnRenderCallback = (id, _phase, actualDuration) => {
  recordPerformance(id, actualDuration);
};

export function ProfileBoundary({ id, children }: { id: string; children: ReactNode }) {
  if (!PERFORMANCE_ENABLED) return <Fragment>{children}</Fragment>;
  return <Profiler id={id} onRender={onRender}>{children}</Profiler>;
}

export function measurePerformance<T>(id: string, operation: () => T): T {
  if (!PERFORMANCE_ENABLED) return operation();
  const start = performance.now();
  try {
    return operation();
  } finally {
    recordPerformance(id, performance.now() - start);
  }
}
