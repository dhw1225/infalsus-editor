# Implementation status — 2026-08-08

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
- Tap, Hold, Flick, segmented Field, BPM, Track, validated custom playback rate, per-kind hit-sound gain, audio transport, validation, undo/redo and autosave recovery;
- editor-only visual-lane OFF/ON preview with aligned control-event anchors and horizontal lane-event movement;
- marquee and Ctrl multi-selection for notes/events, batch time/horizontal transforms, session copy/cut/paste, track-centre mirror, and ground-note overlap protection.
- stable selection IDs across timeline viewport changes, gesture-pinned batch movement membership, and inclusive full-chart time-range selection with canvas or inspector endpoints;
- restrained selected-layer tinting for GROUND/SKY note selections;
- session-only subdivision-grid visibility toggle and overlap-aware Field join boundaries;

## Current verification

- `pnpm test`: 92 deterministic TypeScript tests passed;
- `pnpm build`: production frontend build passed;
- `cargo test --manifest-path src-tauri/Cargo.toml`: 6 Rust tests passed;
- Playwright: 15 Chromium flows pass in the verified serial run, including selected GROUND/SKY tinting, the subdivision-grid toggle, adjacent Field join boundaries, custom playback-rate validation, visual-lane preview/alignment, marquee/event multi-selection, playback pausing, synthetic native import, portable reopen, jacket import, warning persistence, and explicit `sam` rejection.
