# Implementation status — 2026-08-10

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
- draft-based Inspector submission with Enter/blur commit, Escape cancel, no-op history suppression, and atomic multi-selection time/horizontal transforms plus supported GROUND/Hold/Flick common properties;
- restrained selected-layer tinting for GROUND/SKY note selections;
- session-only subdivision-grid visibility toggle and overlap-aware Field join boundaries;

## Current verification

- The Inspector/store regression suite covers draft submission semantics, no-op history suppression, full Field/control-event time offsets, horizontal boundary reuse, supported same-type properties, selection persistence, undo/redo, and atomic conflict rejection.
- `pnpm test`: 99 deterministic TypeScript tests passed;
- `pnpm build`: production frontend build passed;
- `pnpm exec playwright test --workers=1`: 18 Playwright Chromium flows passed; the default 10-worker run remains susceptible to the pre-existing Flick-width drag timing fluctuation;
- `cargo test --manifest-path src-tauri/Cargo.toml`: 7 Rust tests passed; no Rust files were changed.
