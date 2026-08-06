# Testing baseline

The first implementation uses three verification layers:

- Vitest covers deterministic timing, rational values, native sampling thresholds, Field interpolation and safety, JSON validation/migration boundaries, synthetic SPC round trips, and undo/redo patches.
- Playwright covers the creator workflow in Chromium: start the editor, choose each note tool, place notes, inspect the selection, and capture the resulting interface.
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

As of 2026-08-06, the automated suite contains 26 TypeScript tests, 3 Rust tests, and one Playwright creator-flow test. The project tests cover selected-difficulty consistency, free-form constants, difficulty history, and safe stale-chart cleanup. The 10,000-note fixture verifies indexed visible-range correctness; a repeatable GPU frame-time harness is still a milestone 1E refinement.
