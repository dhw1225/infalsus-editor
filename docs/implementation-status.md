# Implementation status — 2026-08-06

## Delivered

- Tauri 2 / React 19 / TypeScript / Vite desktop shell with PixiJS 8 WebGL views.
- Creator-selected one-to-four-difficulty projects, free-form per-chart constants, Zod validation, atomic JSON and creator-asset saves, autosave recovery, and browser-portable fallback.
- AudioContext transport, playback rate, game-style 0.5–10.0 session track speed, BPM/meter perspective grid, arbitrary lead-in offset, and snap subdivisions.
- A unified Web Audio preview clock with rolling judgement scheduling, local OGG/WAV hit-sound asset loading, independent music/hit-sound gain paths, persistent Hold/Field loops, peak compression, and a persisted device-only hit-sound volume control.
- One full-size Pixi perspective editor with a finite-depth four-floor/two-side/SKY cross-section, directly clickable sloped side lanes, bounded directional Flick meshes, layered gameplay-inspired Tap/Hold/Field visuals, object-first left-click and force-place right-click, coalesced mouse/keyboard note movement, Flick/Field edge handles, synchronized beat/millisecond duration editing, independent-geometry Field segment chaining, conditional sample markers, validation, delete, keyboard shortcuts, and patch-based undo/redo.
- Piecewise integrated positive `scroll-speed` projection with shared time/depth inversion; non-positive multipliers are rejected explicitly.
- Immutable time-bucket visibility index with a 10,000-note synthetic test.
- Experimental loss-aware SPC parser/exporter and documented unknown values.
- Original application icon, Windows release executable, NSIS installer, and MSI installer.

## Deferred by roadmap

- Real keyboard/mouse play simulation, scoring, calibration, results, and practice judgement belong to milestone 2.
- Box selection, ground-note span handles, configurable shortcut UI, mirror/quantize/batch transform panels, cover rendering, and a richer interval/waveform performance harness remain milestone 1E refinements.
- Beam, official-skin parity, automatic charting, cloud collaboration, macros, and community publishing are outside milestone 1.

## Verified toolchain

- Node.js 24.19.0 LTS
- pnpm 11.16.0
- Rust/Cargo 1.97.1 stable, MSVC target
- Tauri CLI 2.11.4

Verification now contains 61 deterministic TypeScript tests, 3 Rust tests, five Playwright flows, a production web build, a Tauri release build, and both Windows bundle formats.
