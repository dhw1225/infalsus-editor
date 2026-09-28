# Implementation status — 2026-09-28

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
- marquee and Ctrl multi-selection for notes/events, batch time/horizontal transforms, session copy/cut/paste, track-centre mirror, and ground-note overlap protection that rejects only identical `laneStart`/`laneSpan` ranges with overlapping occupancy, so different ranges, including six simultaneous keys, remain assignable;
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
- press-and-hold `预览` playback: a hold of at least 250 ms starts ordinary transport playback from the current cursor; release, pointer cancellation, focus loss and hidden pages pause and restore the press origin, editor interactions end the preview first, and chart data, dirty state and history are never touched;
- left/right GROUND width handles on a selected middle-lane Tap/Hold head, with integer-lane snapping, a one-lane minimum, `1..5` bounds, snapshot preview and one undoable command;
- per-segment SkyArea selection that directs the Inspector to the clicked segment, and an undoable split before the active segment that keeps segment data, retains the prefix's native group ID and gives the selected suffix a new one;
- independently redrawn Tap/Hold/Flick silhouettes and materials with separate display and logical widths, research-informed Flick cap/backing proportions and head-anchored Hold ribs, as recorded in `note-appearance.md`;
- one ground lane rule for single-note Inspector edits, batch Inspector edits and drag/keyboard clamping: a range is one side lane or one to four contiguous middle lanes. The shared `isLegalGroundLaneRange` predicate matches the validator's lane errors, and single-note lane edits outside it are rejected without history;
- native `track` multipliers always written as float tokens (`1` → `1.0`, `2` → `2.0`, fractional values unchanged), while parsing still accepts integer tokens;
- discrete horizontal SKY alignment for movement: pointer drags and Left/Right keys move only in whole grid steps like snapped time movement, less than half a step keeps the exact source geometry, off-grid centres step to the adjacent grid line in the movement direction, and aligned Left/Right repeats in whole steps after 300 ms;
- native Flick/SkyArea position/width denominators capped at the same 128 limit as the compact Inspector display: pairs whose stored denominators fit are written unchanged, others use the nearest common-denominator pair by largest boundary shift without introducing width or boundary violations, and each difficulty reports one aggregated export warning;
- a Hold tail time handle: under the Select or Hold tool the selected Hold shows the same diamond as SkyArea segments, dragging follows the visual timing map and snap setting with the head fixed, a 1 µs minimum and ground-overlap protection, and commits one undoable command;
- independent SkyArea endpoint handles: every segment start and end exposes symmetric width handles and a centre handle that slides the endpoint while keeping its width, including both sides of each join (upper half for the next start, lower half for the previous end), so neighbouring segments need not meet at the same geometry; crowded distant rows leave the middle third of each segment to its body, and the time diamond stays below the endpoint handles with a hit circle close to its drawn size;
- segment and whole SkyArea selection: a click selects one segment, which moves only horizontally and alone while the chain keeps its time; a double-click selects the whole SkyArea, which moves every segment through time and horizontally; pressing a whole or multi-object selection keeps it for dragging and a click without a drag selects the pressed segment; the Inspector states the current scope for multi-segment chains.

## Deferred

- Milestone 2 play simulation has not started: there is no input timestamping, judgement, scoring, offset calibration, practice mode or results UI. The judgement windows in `src/core/sampling.ts` and the SkyArea safety state machine in `src/core/skyArea.ts` are tested core helpers that the editor does not use yet.

## Current verification — 2026-09-28

- `pnpm test`: 295 tests passed across 33 TypeScript files, including float `track` export, the 128 native SKY denominator limit, discrete aligned SKY movement, independent SkyArea endpoint width/centre edits, segment and whole SkyArea move scopes, join-side and centre hit areas and Hold tail dragging.
- `pnpm build`: production frontend build and strict TypeScript checks passed.
- `pnpm exec playwright test --workers=1`: all 58 Chromium tests passed in about 2.5 minutes against the existing screenshot baselines, including the two performance tests, the discrete aligned drag/arrow-key check, the portable-save precision check, the Hold tail handle, the independent SkyArea endpoint handles and the segment/whole SkyArea moves; no baseline was updated. The new drag check was also confirmed to fail against the previous continuous-zone implementation. The existing SKY move/resize test read the Flick centre field before the committed Inspector edit re-rendered and failed intermittently on the previous code as well; it now waits for the committed value.
- `cargo test --manifest-path src-tauri/Cargo.toml`: 14 Rust library tests passed; no Rust implementation changes were needed.
- `pnpm release:check`: passed for version 0.1.0, Windows x64, current-user NSIS. This work did not build a new installer.

Earlier focused verification remains with its topic: the 2026-09-06 physical-camera and screenshot-measurement acceptance is recorded in `playfield-geometry.md` and `testing.md`, and the 2026-09-22 note-material baselines in `note-appearance.md`. No test depends on the external report path or game files.

The native Camera resource, sensor/focal-length/Gate-Fit parameters, the report's missing physical projection step, and its Euler-vs-matrix discrepancy are documented in `playfield-geometry.md`. Original materials and the auxiliary SKY backdrop are explicitly distinguished from the report's measured geometry. No chart format or project migration is introduced.
