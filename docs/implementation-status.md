# Implementation status — 2026-09-06

## Delivered

- Tauri 2 / React 19 / TypeScript / Vite / PixiJS 8 desktop shell;
- named desktop-project creation under a selected parent and manifest-file opening;
- v2 project manifest plus native UTF-8 chart text at `<difficulty>.spc` beside the manifest;
- native parser/exporter for chart, bpm, track, lane, tap, hold, flick and skyarea;
- exact decimal `beats` Rational storage, microsecond time persistence, BigInt-backed Rational comparison, coherent integer-grid SKY boundary reconstruction, deterministic SkyArea group IDs, and left/right SkyArea boundary easing;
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
- a first-row rolling-median Tap Tempo control with explicit apply/reset plus a collapsible manual-timing strip for current-segment BPM editing and insertion, undoable Beat 0/BPM nudges, deterministic transient navigation, fixed waveform gain levels, BPM/Track focus shared by timeline and perspective views, and a loop/rate-aware accented Web Audio metronome;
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
- a tokenized built-in dark visual system with embedded Inter Variable, Lucide common actions, original chart-tool SVGs, reusable UI primitives, a two-row professional toolbar with first-row resource imports and direct second-row grid/focus controls, a Sound popover, About dialog and typed CSS-to-Pixi `CanvasPalette`;
- a session-only editing/focus workspace pair with F10 switching, compact focus timeline, 68 px tool rail, 304 px inspector, and blocking narrow-window drawers with focus containment, Escape dismissal and trigger-focus restoration;
- a keyboard-complete difficulty tablist with roving focus, a synchronized current-time draft that follows external seek unless actively edited, and resize readiness carrying the rendered layout version and exact Canvas dimensions;
- a transport-owned paused edit cursor: Perspective wheel navigation and judgement-line scrubbing seek through `AudioTransport`, while selection, timing tools, loop changes and resource-import pauses preserve the displayed position instead of restoring a stale transport anchor;
- exact closed-interval Flick/SkyArea geometry: paired width handles preserve each Flick centre or SkyArea endpoint centre and change width symmetrically on one shared coordinate grid, pure-SKY selections use one jointly clamped integer delta, edge placement keeps default widths in bounds, and SkyArea interpolation rebuilds centre/width from quantized boundaries;
- session-only horizontal SKY alignment with an independent `水平对齐` toggle, selectable `16/32/64/128` denominator (default enabled at `64`), fixed-denominator Flick/SkyArea placement, whole-object movement, keyboard movement and symmetric endpoint resizing, gesture-snapshot reconstruction, a restrained independent horizontal SKY helper grid, and exact Inspector/batch/mirror/copy exceptions;
- explicit Inspector merging for selected SkyAreas whose neighboring segments are within the BPM-aware connection tolerance (`≤2 ms` below 300 BPM, `≤1 ms` at or above 300 BPM), with exact Rational horizontal endpoint contact checks, preserved segment data, native group identity retention, and one undoable history command;
- inert letterboxing, stable viewport/version readiness, narrow width-handle hit regions, pointer-free decorative note geometry, and safe overlapping renderer teardown without clearing shared text textures;
- latest-request-wins transport restarts across rapid seek, playback-rate and loop changes, including the interval while Web Audio resume or hit-sound preparation is still pending;
- report-based G coordinates and a physical Horizontal-Gate-Fit camera (51.945° effective vertical FOV at 16:9) in a fitted 16:9 viewport; independent floor/side/wall/frame/rail geometry, precise SKY anchors, finite runtime endpoint, full static near/far geometry, camera clipping, perspective-correct original materials, and shared ray/plane inversion;
- public-frame median colour calibration, scene-private immutable `CanvasPalette`/material configuration, an original generated abstract atmosphere texture, and no copied game bitmap, mesh, shader, material or container data;
- a parameterized WebGL Mesh path with explicit UVs, scene-owned shader uniforms, deterministic scan/noise phases and bounded glow resolution, plus a matching multi-layer Canvas `Graphics` fallback;
- independent Tap/Hold/Flick/SkyArea materials, palette-aware pooled selection/feedback geometry, capped node/graphics reuse, immutable visible-time indexing, and separate scene-update/GPU-render performance probes for 1k/10k/30k charts;

## Current verification — 2026-09-06

- `pnpm test`: 256 tests passed across 32 TypeScript files. New coverage checks native physical-camera projection references within 0.1 px at 1920×1080, Horizontal Gate Fit (51.945° effective vertical FOV), and eight independent gameplay screenshot measurements within 1% (maximum observed error 0.542%), fixed 16:9 fitting, independent side-strip geometry, variable projected slopes, floor/side/SKY inversion, near/far clipping with UV interpolation, separate static and runtime lengths, thin-note pointer hits and non-overlapping width-handle regions.
- `pnpm build`: production frontend build and strict TypeScript checks passed.
- `pnpm test:e2e --workers=1 --ignore-snapshots`: all 46 Chromium tests passed. Seven affected visual baselines were then updated in the dedicated visual suites. A subsequent `pnpm test:e2e --workers=1` passed all 46 against those baselines, including the two performance tests.
- `pnpm test:perf`: both dedicated SwiftShader performance tests passed again. Existing limits remain unchanged: 10k scene-update P95 <8 ms, >20 ms samples <1%, scene/update and render maxima <50 ms after warm-up, and bounded resources across 1k/30k seek/resize/project changes.
- Browser coverage includes Canvas/WebGL physical-camera frame exports and geometry, inert letterboxing, side-lane Hold rendering, unsnapped keyboard movement with undo/redo, edit/focus reprojection, 960×640/1024×768 and DPR=2, the retained SKY backdrop, existing editor/persistence/audio workflows, and the StrictMode/fallback text-pool lifetime regression. No test depends on the external report path or game files.
- `cargo test --manifest-path src-tauri/Cargo.toml`: 14 Rust library tests passed; no Rust implementation changes were needed.
- `pnpm release:check`: passed for version 0.1.0, Windows x64, current-user NSIS. This work did not build a new installer.

The native Camera resource, sensor/focal-length/Gate-Fit parameters, the report's missing physical projection step, and its Euler-vs-matrix discrepancy are documented in `playfield-geometry.md`. Original materials and the auxiliary SKY backdrop are explicitly distinguished from the report's measured geometry. No chart format or project migration is introduced.
