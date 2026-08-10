# Implementation status — 2026-08-11

## Delivered

- Tauri 2 / React 19 / TypeScript / Vite / PixiJS 8 desktop shell;
- named desktop-project creation under a selected parent and manifest-file opening;
- v2 project manifest plus native UTF-8 chart text at `<difficulty>.spc` beside the manifest;
- native parser/exporter for chart, bpm, track, lane, tap, hold, flick and skyarea;
- exact decimal `beats` Rational storage, microsecond time persistence, deterministic SkyArea group IDs, and left/right SkyArea boundary easing;
- unknown and invalid native rows retained with warnings;
- welcome-page `.spc/.txt` import that creates a new project after difficulty/level selection;
- manifest editor extension for offset; legacy lane-visibility mirrors remain compatible while native lane events are written to SPC;
- browser `infalsus-portable-v2` envelope and atomic desktop text saves;
- shared creator-resource archiving for audio and PNG/JPEG/WebP jackets, stored beside the manifest;
- Tap, Hold, Flick, segmented SkyArea, BPM, Track, validated custom playback rate, per-kind hit-sound gain, audio transport, validation, undo/redo and autosave recovery;
- editor-only visual-lane OFF/ON preview with aligned control-event anchors and horizontal lane-event movement;
- marquee and Ctrl multi-selection for notes/events, batch time/horizontal transforms, session copy/cut/paste, track-centre mirror, and ground-note overlap protection.
- stable selection IDs across timeline viewport changes, gesture-pinned batch movement membership, and inclusive full-chart time-range selection with canvas or inspector endpoints;
- draft-based Inspector submission with Enter/blur commit, Escape cancel, no-op history suppression, and atomic multi-selection time/horizontal transforms plus supported GROUND/Hold/Flick common properties;
- restrained selected-layer tinting for GROUND/SKY note selections;
- independent session-only GROUND/SKY subdivision-grid visibility controls, single-grid surface highlighting, and overlap-aware SkyArea join boundaries;
- compact fraction display and exact fraction/decimal input for persistent Flick/SkyArea coordinates, an undoable active-segment SkyArea tail-time handle with suffix translation, and native `chart`/`bpm` output with at least two BPM decimal places;
- an always-present collapsible waveform timeline with adaptive seconds/beats, multiresolution worker-generated peaks, a dedicated event row and transparent SKY-over-six-lane-GROUND preview in both detailed and density modes, pointer-centred zoom, pan, follow, fit and centre controls;
- stable previous/next object navigation, undoable first-beat alignment, session-only loop editing, native Web Audio looping and per-iteration hit-sound replay;

## Current verification

- The Inspector/store regression suite covers draft submission semantics, fraction/decimal Rational input, no-op history suppression, full SkyArea/control-event time offsets, active-segment tail preview and suffix translation, horizontal boundary reuse, supported same-type properties, selection persistence, undo/redo, cancel, and atomic conflict rejection.
- `pnpm test`: 121 deterministic TypeScript tests passed, including compact Rational display, native BPM decimal formatting, waveform pyramid, timeline transforms/order, independent SkyArea boundary easing, segmented/overlapping SkyArea preview geometry, independent surface-grid session state, session-state history isolation and loop scheduling;
- `pnpm build`: production frontend build passed;
- `pnpm test:e2e -- --workers=1`: 20 Playwright Chromium flows passed, including fraction-aware Flick/SkyArea Inspector editing, multi-Flick width Apply, SkyArea tail dragging in both directions with synchronized duration, synthetic pulse-waveform display, scrubbing, zooming, centring, first-beat alignment, loop wrap, collapse/expand, and visual screenshots of straight/curved, offset-segment and overlapping SkyAreas above readable ground notes; the default 10-worker run remains susceptible to the pre-existing Flick-width drag timing fluctuation;
- `cargo test --manifest-path src-tauri/Cargo.toml`: 7 Rust tests passed; no Rust files were changed.
