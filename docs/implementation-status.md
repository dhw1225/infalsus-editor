# Implementation status — 2026-08-07

## Delivered

- Tauri 2 / React 19 / TypeScript / Vite / PixiJS 8 desktop shell;
- named desktop-project creation under a selected parent and manifest-file opening;
- v2 project manifest plus native UTF-8 chart text at `<difficulty>.spc` beside the manifest;
- native parser/exporter for chart, bpm, track, lane, tap, hold, flick and skyarea;
- exact decimal `beats` Rational storage, microsecond time persistence, deterministic Field group IDs, and left/right Field boundary easing;
- unknown and invalid native rows retained with warnings;
- welcome-page `.spc/.txt` import that creates a new project after difficulty/level selection;
- manifest editor extension for offset; legacy lane-visibility mirrors remain compatible while native lane events are written to SPC;
- browser `infalsus-portable-v2` envelope and atomic desktop text saves;
- shared creator-resource archiving for audio and PNG/JPEG/WebP jackets, stored beside the manifest;
- no old JSON chart migration and no `sam` container support;
- Tap, Hold, Flick, segmented Field, BPM, Track, validated custom playback rate, per-kind hit-sound gain, audio transport, validation, undo/redo and autosave recovery;
- editor-only visual-lane OFF/ON preview with aligned control-event anchors and horizontal lane-event movement;
- marquee and Ctrl multi-selection for notes/events, batch time/horizontal transforms, session copy/cut/paste, track-centre mirror, and ground-note overlap protection.

## Current verification

- `pnpm test`: 84 deterministic TypeScript tests passed;
- `pnpm build`: production frontend build passed;
- `cargo test --manifest-path src-tauri/Cargo.toml`: 6 Rust tests passed;
- Playwright: 10 Chromium flows pass, including custom playback-rate validation, visual-lane preview/alignment, marquee/event multi-selection, playback pausing, synthetic native import, portable reopen, jacket import, warning persistence, and explicit `sam` rejection.
