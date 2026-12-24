export type StressDensity = "steady" | "mixed" | "peak";

/** Synthetic native text, shared by the browser import and the node benchmark.
 * Each group is 25 authored objects: 16 taps, 2 holds, 6 flicks, 1 two-part SKY.
 * The first chord is a six-key press, followed by taps beside sustained keys.
 * The 2–3 Hold and the narrower 3 Hold overlap intentionally. */
export function stressChart(count: number, density: StressDensity = "steady"): string {
  if (count <= 0 || count % 25) throw new Error("Use complete 25-note groups");
  const rows = ["chart(240,4)"];
  let t = 160;
  for (let group = 0; group < count / 25; group++) {
    // 78.125 notes/s, short bursts at 250 notes/s every 80 groups, or
    // one eight-second peak at the start for wall-clock browser sampling.
    const dense = density === "mixed" ? group % 80 >= 72 : density === "peak" && group < 80;
    const span = dense ? 100 : 320;
    if (group % 30 === 0) {
      rows.push(`bpm(${t},${group % 60 ? 237.5 : 240},4)`,
        `track(${t},${group % 60 ? 1.2 : 1.0})`, `lane(${t},5,${group % 60 ? 0 : 1})`);
    }
    rows.push(`hold(${t},2,2,${span - 5})`, `hold(${t},3,1,${span - 5})`);
    for (let chord = 0; chord < 4; chord++) {
      for (const lane of [0, 1, 4, 5]) rows.push(`tap(${t + chord * span / 4},1,${lane})`);
    }
    for (let i = 0; i < 6; i++) {
      const at = t + Math.floor(i / 2) * span / 4;
      rows.push(`flick(${at},${i % 2 ? 19 : 13},32,10,${i % 2 ? 16 : 4})`);
    }
    rows.push(`skyarea(${t},10,32,12,22,32,14,1,2,${span / 2},${group})`,
      `skyarea(${t + span / 2},22,32,14,10,32,12,2,1,${span / 2},${group})`);
    t += span;
  }
  return rows.join("\n");
}

export function distribution(samples: readonly number[]) {
  if (!samples.length) throw new Error("Missing performance samples");
  const sorted = [...samples].sort((a, b) => a - b);
  const quantile = (fraction: number) => sorted[Math.ceil(fraction * sorted.length) - 1];
  return { n: sorted.length, p50: quantile(0.5), p95: quantile(0.95), p99: quantile(0.99), max: quantile(1) };
}

/** Preserve raw numbers for assertions and attachments. Node's clock returns
 * floating-point milliseconds, so limit its printed precision in summaries. */
export function report(label: string, measurements: object) {
  console.log(label, JSON.stringify(measurements, (_key, value) =>
    typeof value === "number" ? +value.toFixed(4) : value));
}
