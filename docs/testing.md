# Testing baseline

The first implementation uses three verification layers:

- Vitest covers deterministic musical/visual timing, repeated adjacent-grid movement, finite-depth floor/side/SKY projection and inversion, legal note translation and fixed-opposite-edge resizing, rational values, native sampling thresholds, hit-sound asset fallback and event mapping, rolling schedule cursors, persistent-loop scheduling, device preference fallback, Field interpolation/ranges, JSON validation boundaries, synthetic SPC round trips, and coalesced undo/redo gestures.
- Playwright covers the Chromium creator workflow entirely in the perspective editor: startup focus/menu interaction, audio timeline visibility, endpoint clamping and paused scrubbing, centre/left-side/right-side/SKY placement, mouse and keyboard note movement, repeated Down movement, unsnapped continuous nudging, Field/Flick edge handles, right-click force placement, synchronized durations, independent Field joins, identical hit-sound scheduling with and without synthetic WAV audio, persisted volume and mute, difficulty operations, portable reopen, and a synthetic gameplay-visual screenshot.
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

As of 2026-08-06, the automated suite contains 61 TypeScript tests, 3 Rust tests, and five Playwright tests. The project tests cover selected-difficulty consistency, free-form constants, difficulty history, safe stale-chart cleanup, game-style visual distance integration, positive scroll-speed enforcement, finite floor/side/SKY projection, legal gesture bounds and single-entry undo, repeated previous-subdivision movement, bounded mirrored Flick geometry, fractional BPM-aware duration conversion without floating-point display tails, independent Field joins, hit-sound asset loading/mapping/scheduling, device volume persistence, timeline display clamping, and complete Field ranges. The 10,000-note fixture verifies indexed visible-range correctness; a repeatable GPU frame-time harness is still a milestone 1E refinement.
