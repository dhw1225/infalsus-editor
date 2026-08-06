# Testing baseline

The first implementation uses three verification layers:

- Vitest covers deterministic musical/visual timing, finite-depth floor/side/SKY projection and inversion, side-lane width/elevation, cross-lane folds, rational values, native sampling thresholds, Field interpolation/ranges, JSON validation boundaries, synthetic SPC round trips, and undo/redo patches.
- Playwright covers the Chromium creator workflow entirely in the perspective editor: startup focus/menu interaction, centre/left-side/right-side/SKY placement, lane 0/5 inversion, object-first selection, synchronized beat/millisecond durations, independent Field joins and suffix retiming, multi-segment visibility, speed scaling, invalid-speed rejection, difficulty operations, portable reopen, and a synthetic gameplay-visual screenshot.
- Cargo tests enforce project-path containment in the privileged persistence layer.

No official chart, audio, image, assembly, or extracted asset is used as a fixture. SPC tests are generated from short synthetic strings.

## Commands

```powershell
pnpm test
pnpm build
pnpm test:e2e
cargo test --manifest-path src-tauri/Cargo.toml
```

The performance acceptance fixture uses 10,000 indexed note records. The production canvas and waveform worker are connected to the optimized paths; a 1920×1080, 60 FPS GPU timing harness remains to be automated.

## Current result

As of 2026-08-06, the automated suite contains 42 TypeScript tests, 3 Rust tests, and two Playwright tests. The project tests cover selected-difficulty consistency, free-form constants, difficulty history, safe stale-chart cleanup, game-style visual distance integration, positive scroll-speed enforcement, finite floor/side/SKY projection, locally calibrated composition ratios, valid right-side notes, bounded mirrored Flick geometry, fractional BPM-aware duration conversion without floating-point display tails, independent Field joins, and complete Field ranges. The 10,000-note fixture verifies indexed visible-range correctness; a repeatable GPU frame-time harness is still a milestone 1E refinement.
