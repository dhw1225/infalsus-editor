# Implementation status — 2026-12-25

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
- a resizable, independently collapsible timeline below the perspective stage with height-aware rendering and hit tests, adaptive seconds and beat ticks, a multiresolution waveform, an event strip, six GROUND lanes, transparent SkyAreas and directional Flick markers. Detailed and density views support pointer-centred zoom, pan, follow, fit and centre.
- stable previous/next object navigation, undoable first-beat alignment, session-only loop editing, native Web Audio looping and per-iteration hit-sound replay;
- a Timing page alongside Properties with rolling-median Tap Tempo, explicit apply/reset, current-segment BPM editing and insertion, undoable Beat 0/BPM nudges, transient navigation, waveform gain, shared BPM/Track focus and a loop/rate-aware Web Audio metronome.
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
- async browser/desktop `AppDataRepository` as the sole autosave/preferences gateway, schema-versioned volume and layout preferences, fixed-kind atomic Rust IPC, verified one-time localStorage migration and StrictMode-safe recovery initialization;
- browser-global-free core ID generation with fixed-source uniqueness coverage, plus compiler-enforced unused-local and unused-parameter checks;
- x64 current-user NSIS-only release checks, Cargo-sourced desktop versioning, SHA-256 generation and Info-level 2 MiB standard-directory logs without project content;
- [Editor UI 2.0](editor-ui-2.md) with separate desktop and browser actions, a project menu with save state, central transport, independent chart speed and snapping, a 72 px tool rail, original tool icons, sound and settings controls, keyboard-accessible dialogs and a status bar that navigates to validation issues.
- a responsive [welcome screen](editor-ui-2.md#图标与欢迎页) with a static score projected by the editor camera. Tap and Hold follow the lane surfaces and beat lines. SkyArea starts at the SKY judgement bar. The app, favicon and desktop icons share one SVG source.
- independent inspector width, timeline height and collapse preferences, responsive tool and inspector drawers, keyboard resizing and cancellation, layout reset and an F10 immersive editing mode. Device settings stay outside project data and history.
- a grouped inspector for metadata, individual objects, multi-selection and ranges. SkyArea edits expose movement scope, segment navigation, paired endpoint values, left/right curve previews and chain operations. Saving with Ctrl+S submits valid single edits while batch actions remain explicit.
- difficulty tabs with roving focus, independent time readouts, precise tempo and seek drafts, CSS-pixel hit tests at fractional display scales and render readiness tied to layout version and actual Canvas dimensions.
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
- `长按预览` starts ordinary transport playback at the edit cursor after a 250 ms hold. Release, pointer cancellation, focus loss and hidden pages pause and restore the press origin. Editor interactions end preview first. Preview leaves data, dirty state and history intact.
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

## Milestone 2 — chart playtesting

- F9 opens an independent read-only workspace for the current difficulty, including unsaved changes. It preserves edit position, selection, scroll, tools, loops, undo and recovery state. Only an explicit jump from a record seeks and selects its source note or Field segment.
- [Pure TypeScript simulation](playtest-architecture.md) compiles integer-microsecond steps, six candidate queues, independent continuous-note state, stamped gestures and deterministic replay. Bounded checkpoints support delayed input repair. [Rule evidence](playtest-mechanics.md) separates retail Wiki records from older Demo observations and replaceable compatibility choices.
- The [device layer](playtest-devices.md) maps event timestamps to the Web Audio output clock and handles primary and alternate keys, relative and absolute pointer input, three offsets, sound controls and calibration. The independent input check measures keyboard rollover and pointer event intervals. Playback rate and chart speed are independent.
- [Projected feedback](playtest-feedback.md) includes keyboard, side and sustain responses, a SKY cursor, swept Flick feedback, Field safety and lockout, per-position judgements, an optional HUD, reduced motion and desktop fullscreen. WebGL batches geometry and Canvas uses the same projections.
- A local A/B timeline in setup previews the exact cut-in, including active sustains and silent lead-ins. Users can scrub with mouse or touch, jump by note, zoom a section, fine-tune from the keyboard and loop without setting an editor range first.
- [Play and practice](playtest-user-guide.md) cover manual, two assisted and automatic modes, mirror, pre-roll, interruption recovery, current position, selection, custom range and loops. A single whole-chart run opens the overview. Practice returns to standby with analysis on demand. Results include signed timing distributions, motion evidence, score comparisons within a manual session, replay and local retry.
- The [playable combination drill](../tests/fixtures/edge-drills.spc) covers S/D transfers, partial Flick overlaps with a Field, rapid changes in Field position and dense directional runs. Both the keyboard and pointer guides can be sampled and submitted as ordinary manual inputs. Analysis identifies the exact movement packet responsible for each Flick, and simultaneous reactions distinguish the two affected note types. A per-lane timeline marks full releases and coverage overlaps. A dual trace shows the swept Flick and the underlying Field's safety at the same instant.
- The desktop workspace waits for explicit answers before restoring or replacing a project. It cancels pending workspace switches when the confirmation opens.

## Remaining checks

- Confirm retail details that have no version-matched evidence, including ambiguous overlaps, Field re-entry and extra clear counters. The older Demo remains a separate research profile. No runtime game installation is required.
- Physical keyboard rollover, sustained high-polling mouse intervals, speaker and display latency, hardware pointer lock and mixed-monitor DPI transitions need [device testing](playtest-testing.md). Synthetic timestamps do not measure hardware precision.

## Milestone 2 verification — 2026-12-25 UTC+8

- The frontend passed 1,109 tests in 53 files, the production build and all 128 single-worker Chromium cases. The new tests check immediate SKY cursor movement, relative mouse settings and a single-frame update of the practice start marker and preview. In addition to the first 32 playtest screenshots, the combination tests cover 19 new views and 14 reviewed changes to existing views. The practice timeline adds two views at 960×640 and 1440×900. Sixteen existing screenshots changed after individual review of the layout and copy. The suites include separate WebGL and Canvas paths and the editor regression suite.
- Both original performance scenarios, five playtest core stress cases, three browser stress cases and six production backend runs passed. Earlier WebView2 checks covered manual inputs and three 30k load samples. At 150% scaling, the isolated desktop timeline build also passed zoomed seeking, full-screen transitions, two practice loops and recovery checks.
- All 14 Rust tests, the release configuration check, the unbundled Windows x64 build and whitespace checks passed. No installer was created.

See the [acceptance log](playtest-testing.md) and [measurement conditions and results](playtest-performance.md) for this build.

## Historical editor UI 2.0 verification — 2026-12-24

- `pnpm test` passed 318 tests across 35 files. Coverage includes the welcome illustration geometry, timing and native format rules, guide reuse, viewport hit boundaries, timeline geometry and application preferences.
- `pnpm build` passed strict TypeScript checks and created the production frontend.
- `pnpm test:e2e --workers=1` passed 72 Chromium tests in about 3.1 minutes, including the two performance scenarios. The 30 Windows visual baselines include ten reviewed updates and a new desktop welcome screen at 960×640. Pixel thresholds and performance requirements are unchanged.
- `pnpm test:perf` separately passed both scenarios. A 129-frame follow run on the 10k-note fixture measured 3.90 ms scene-update P95, 7.20 ms render-call P95 and 1.10 ms timeline P95. The 30k project peaked at 166 scene nodes. See [testing](testing.md) for sample conditions and limits.
- `cargo test --manifest-path src-tauri/Cargo.toml` passed all 14 Rust library tests. The desktop frontend round trip uses a simulated Tauri bridge. Physical mixed-DPI monitors, native file pickers and the installer remain desktop checks.
- `pnpm tauri build --no-bundle` built the Windows executable. Changing only the ICO timestamp triggered a resource rebuild. All six embedded icon sizes matched `src-tauri/icons/icon.ico` byte for byte.
- `pnpm release:check` passed for version 0.1.0, Windows x64, current-user NSIS. No installer was built. `git diff --check` passed.

See [Editor UI 2.0](editor-ui-2.md) for the workflow map and viewport measurements, [playfield geometry](playfield-geometry.md) for physical-camera acceptance and [note appearance](note-appearance.md) for material baselines. Tests use synthetic inputs without dependencies on game files or external report paths.
