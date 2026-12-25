import { describe, expect, it } from "vitest";
import { parseNativeChart } from "../src/core";
import { compilePlayChart, PlaySession, type PlayInput } from "../src/core/playtest";
import { GroundGuide } from "../src/playtest/groundGuide";
import { practiceChart } from "../src/playtest/practice";
import { guideBand, SkyGuide } from "../src/playtest/skyGuide";
import { down, move, T, up } from "./helpers/playtest";
import text from "./fixtures/edge-drills.spc?raw";

// Convert both *displayed* suggestions back into ordinary input. Neither
// assisted grades nor internal target events are fed to the manual run.
describe("imported handoff and SKY drill", () => {
  for (const mirror of [false, true]) {
    it.each([.5, 1, 1.5, 2])((mirror ? "mirrored" : "normal") + " gestures play all 66 targets at %f×", rate => {
      const { chart, warnings } = parseNativeChart(text);
      expect(warnings).toEqual([]);
      const before = structuredClone(chart);
      const source = practiceChart(chart, mirror);
      const assisted = compilePlayChart(source, { rate, mirror, mode: "auto" });
      const manual = compilePlayChart(source, { rate, mirror, mode: "manual" });
      const keys = new GroundGuide(assisted);
      const pointer = new SkyGuide(assisted);
      const fields = source.notes.flatMap(n => n.type === "field" ? n.segments : []);
      for (const hz of [120, 240, 1000]) {
        const inputs: PlayInput[] = [];
        let held = 0;
        let x = T / 2;
        for (let i = 0; ; i++) {
          const t = Math.round((i + .375) * T * rate / hz);
          if (t > manual.finishUs) break;
          const mask = keys.maskAt(t);
          for (let k = 0; k < 6; k++) if ((mask ^ held) & (1 << k)) {
            inputs.push((mask & (1 << k) ? down : up)(t, k));
          }
          held = mask;
          const band = guideBand(fields.filter(s => s.startUs <= t && t < s.endUs), t);
          const next = Math.round(pointer.at(t, band) * T);
          if (next !== x) inputs.push(move(t, next, x));
          x = next;
        }
        const run = new PlaySession(manual);
        run.feed(inputs);
        const events = run.finish();
        expect(events, String(hz)).toHaveLength(66);
        expect(events.filter(e => e.grade !== "exactPlus" || e.auto)
          .map(e => [e.target.timeUs, e.target.family, e.grade, e.reason, e.errorUs]), String(hz)).toEqual([]);
        expect(events.at(-1)).toMatchObject({ combo: 66, score: 100_000_066 });
      }
      expect(chart).toEqual(before);
    });
  }
});
