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
- same-name creator-resource replacement without empty history entries, with playback paused before manifest changes and desktop overwrite archives continuing through the normal atomic save path;
- Tap, Hold, Flick, segmented SkyArea, BPM, Track, validated custom playback rate, per-kind hit-sound gain, audio transport, validation, undo/redo and autosave recovery;
- editor-only visual-lane OFF/ON preview with aligned control-event anchors and horizontal lane-event movement;
- marquee and Ctrl multi-selection for notes/events, batch time/horizontal transforms, session copy/cut/paste, track-centre mirror, and ground-note overlap protection.
- stable selection IDs across timeline viewport changes, gesture-pinned batch movement membership, and inclusive full-chart time-range selection with canvas or inspector endpoints;
- draft-based Inspector submission with Enter/blur commit, Escape cancel, no-op history suppression, and atomic multi-selection time/horizontal transforms plus supported GROUND/Hold/Flick common properties;
- restrained selected-layer tinting for GROUND/SKY note selections;
- independent session-only GROUND/SKY subdivision-grid visibility controls, single-grid surface highlighting, and overlap-aware SkyArea join boundaries;
- compact fraction display and exact fraction/decimal input for persistent Flick/SkyArea coordinates, an undoable active-segment SkyArea tail-time handle with suffix translation, and native `chart`/`bpm` output with at least two BPM decimal places;
- an always-present collapsible waveform timeline with adaptive seconds/beats, multiresolution worker-generated peaks, a dedicated event row, transparent SkyArea overlays and yellow/green directional Flick markers above the six-lane GROUND preview in detailed and density modes, pointer-centred zoom, pan, follow, fit and centre controls;
- stable previous/next object navigation, undoable first-beat alignment, session-only loop editing, native Web Audio looping and per-iteration hit-sound replay;
- a collapsible manual-timing strip with rolling-median Tap Tempo, current-segment BPM editing and insertion, undoable Beat 0/BPM nudges, deterministic transient navigation, fixed waveform gain levels, BPM/Track focus shared by timeline and perspective views, and a loop/rate-aware accented Web Audio metronome;
- SkyArea-first domain APIs throughout core, store, tools, timeline and audio, with legacy `type: "field"` retained only at persistence/compatibility boundaries and fixtures;
- `AudioTransport` retained as a stable façade over music-source, playback-clock, hit-sound scheduler, metronome scheduler and decode/analysis collaborators;
- the editor store composed from document/difficulty, command-history, selection/editing and playback/timeline slices while keeping permanent document mutations behind one history gateway;
- TimelineScrubber composed from pure controls/overlay, a model-only Canvas renderer, viewport/auto-follow and gesture hooks, plus independent hit geometry;
- Perspective rendering split into Pixi lifecycle, shared layers/node pool, static track rendering, model-only note/control rendering, selection geometry, feedback rendering and keyboard/pointer interaction controllers;
- the animation-frame playback position isolated from the low-frequency editor store, with field-level App/Toolbar selectors and independent Perspective, playhead, auto-follow and time-readout subscriptions;
- hit-sound scheduling backed by binary-search start windows plus an augmented persistent-interval index, including loop-iteration window decomposition and 1k/10k/30k stress coverage;
- project-session epochs, independent audio load/playback generations, latest-value asset refs and a failure-tolerant FIFO save/archive queue, including stale-result isolation for repeated project IDs;
- CSP-safe candidate-bundle validation before history or gesture commit, safe-integer overflow rejection for timing mutations/native rows, normalized seek results, and playback/gesture history guards;
- Windows direct-child/case-insensitive project target validation, exact manifest/chart payload matching, canonical symlink containment and 16 MiB/64 MiB/1 GiB input limits across TypeScript and Rust;
- native text-editing shortcuts, explicit current-time draft commit/cancel, async dialog duplicate-submit protection, and complete Perspective pointer-cancel cleanup;
- async browser/desktop `AppDataRepository` as the sole autosave/preferences gateway, schema-versioned volume preferences, fixed-kind atomic Rust IPC, verified one-time localStorage migration and StrictMode-safe recovery initialization;
- browser-global-free core ID generation with fixed-source uniqueness coverage, plus compiler-enforced unused-local and unused-parameter checks;
- x64 current-user NSIS-only release checks, Cargo-sourced desktop versioning, SHA-256 generation and Info-level 2 MiB standard-directory logs without project content;
- a tokenized built-in dark visual system with embedded Inter Variable, Lucide common actions, original chart-tool SVGs, reusable UI primitives, two-row professional toolbar, View/Sound popovers, About dialog and typed CSS-to-Pixi `CanvasPalette`;

## Current verification

- The Inspector/store regression suite covers draft submission semantics, fraction/decimal Rational input, no-op history suppression, full SkyArea/control-event time offsets, active-segment tail preview and suffix translation, horizontal boundary reuse, supported same-type properties, selection persistence, undo/redo, cancel, and atomic conflict rejection.
- `pnpm test`: 182 deterministic TypeScript tests passed across 24 files, adding browser-global-free ID uniqueness, preference schema/adapters, FIFO desktop writes, verified legacy migration, damaged-target preservation and CSS-to-Pixi palette resolution to the existing timing, geometry, audio and 1k/10k/30k pressure coverage;
- `pnpm build`: production frontend build passed;
- `pnpm test:e2e -- --workers=1`: 29 Playwright Chromium flows passed, including same-name audio replacement, playback-safe jacket import, native Ctrl+Z, current-time draft semantics, playback mutation guards, dirty portable-import preservation, 1024 keyboard/popover access, About content, browser recovery and nine forced-Canvas visual baselines;
- `pnpm test:perf`: the development-only React Profiler regression confirmed zero per-frame Inspector, static-toolbar and project-operation commits during ordinary and continuous-follow playback. Ordinary playback did not redraw the timeline Canvas; continuous-follow Canvas P95 stayed below 8 ms and cumulative work below 250 ms/s, so no offscreen cache or follow-rate cap was introduced;
- `cargo test --manifest-path src-tauri/Cargo.toml`: 14 Rust tests passed, adding fixed application-data kinds, kind-specific limits and concurrent atomic write coverage to project path and payload validation.
