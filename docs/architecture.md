# Architecture decision record

## Status

Accepted for milestone 1 on 2026-08-06.

## Decision

The editor is a Tauri 2 desktop application with a React 19/Vite interface and PixiJS 8 WebGL rendering. The application is split into four dependency layers:

1. `src/core`: immutable project types, v2 schema validation, musical and visual timing, pure perspective geometry, sampling, validation, SkyArea interpolation, and native chart text conversion.
2. `src/store`: command/history transactions and transient editor state.
3. `src/components` and `src/audio`: React panels, Pixi canvases, and an AudioContext-backed transport.
4. `src-tauri`: narrowly scoped desktop file operations.

Dependencies flow downward only. In particular, core code does not know that a browser, React, or Tauri exists.

## Clock and rendering

When audio is loaded, `AudioContext.currentTime` is the sole playback clock. A render frame asks the transport for current chart time and publishes that integer-microsecond position to a dedicated playback-position Zustand store; the document/editor store is never written by the animation loop. Perspective rendering, the DOM playhead and the separate time readouts subscribe directly to that high-frequency store. Pausing, seeking, and playback-rate changes establish a new clock anchor; they never add frame deltas to the prior visual position.

The single authoring canvas projects chart objects through one visual timing map and a finite-depth calibrated cross-section. Pure core geometry models four flat centre lanes, separately raised left/right side surfaces, and an independent SKY plane. Projection and surface-specific inversion share the same formula, so a pointer on a sloped side surface resolves to logical lane 0/5 while SKY resolves to a rational horizontal position. Chart `scroll-speed` events are integrated piecewise, while the session track-speed preference scales distance without entering project data or command history.

Pixi keeps persistent scene-layer containers for the static track, grid, bodies, SkyAreas, note heads, events, editing feedback, and overlays. Static calibrated surfaces rebuild only after a resize; visible chart objects keep ID-keyed containers whose Graphics geometry is refreshed from chart state and the current Web Audio time. Lightweight glow modulation derives from that playback time rather than accumulated frame deltas. Rendering never mutates chart data.

`usePerspectivePixi` owns Application initialization, WebGL-to-Canvas fallback, resize observation, ordered layer creation and teardown. Shared scene helpers define the layer/node contracts, while `staticTrackRenderer` owns calibrated track surfaces, surface highlights, subdivision grids, lane-OFF shadows and judgement lines. Dynamic objects and interaction state consume those layers without owning renderer lifecycle.

Dynamic perspective work is split again by responsibility. `perspectiveObjectRenderer` consumes a render model and callbacks without importing Zustand; `PerspectiveNodePool` preserves ID-keyed Pixi containers; `PerspectiveSelectionRegistry` owns pure screen-polygon marquee hits; and `perspectiveFeedbackRenderer` draws handles and transient overlays. Pointer/scrub/marquee gestures live in `PerspectiveInteractionController`, while keyboard movement and wheel seeking live in their own hook. `PerspectiveEditor` reads session state, constructs timing maps, and wires these collaborators so each completed gesture still commits through one history command.

The main timeline is a separate Canvas 2D workspace above the perspective editor. Audio decoding produces a multiresolution peak pyramid: the base level takes the cross-channel maximum absolute peak for each 256 source frames and each following level merges two adjacent peaks. A worker and the synchronous fallback call the same pure builder. The renderer selects a level near one to two samples per device pixel and redraws the static ruler, waveform, beat grid, object band and loop overlay only when their inputs change; the DOM playhead and timeline clock subscribe to playback position independently. Auto-follow also owns an isolated playback-position subscription, so ordinary playback does not render `TimelineScrubber` or redraw its Canvas before the cursor enters the follow zone.

Timeline object ordering, viewport transforms, adaptive 1/2/5 ticks, density aggregation and loop normalization live in pure TypeScript. `TimelineView`, collapse state and `LoopRange` are session state: project creation/open resets them, difficulty switching retains them, and none enter the manifest, autosave dirty state or command history. Setting beat zero is the exception because it intentionally edits `baseTiming.offsetUs` through one normal undoable command.

`TimelineScrubber` is a composition façade: `TimelineControls` and `TimelineOverlay` own DOM presentation, `useTimelineViewport` owns resize/view normalization and playback auto-follow, and `useTimelineGestures` owns scrub, pan, wheel and loop-range pointer state. Canvas drawing receives a complete immutable render model, while marker hit geometry is exported as pure functions shared with tests rather than reaching into the renderer.

The expanded timeline also owns a collapsible manual-timing strip. Tap Tempo keeps only a component-local rolling interval estimator until an explicit history command applies the result. Beat-zero/BPM nudges and tempo insertion use the normal store command gateway; waveform gain, event focus and metronome state remain session preferences. Audio analysis produces deterministic transient navigation anchors beside the waveform pyramid in the same worker/fallback path. These anchors are never interpreted as BPM.

`AudioTransport` is a stable façade over five focused collaborators: `WebAudioMusicSource` owns the decoded music buffer and source lifecycle, `PlaybackClock` owns anchor/rate/loop normalization, `HitSoundScheduler` owns look-ahead key-sound scheduling, `MetronomeScheduler` owns beat-click scheduling, and `audioDecoder` owns decode plus worker-backed waveform/transient generation. With audio the music source configures the native `AudioBufferSourceNode` loop and the clock clamps the range to the decoded duration; silent preview keeps the same modulo clock in chart time. Hit-sound starts are sorted and queried by binary-search windows, while persistent Hold/SkyArea intervals use an augmented interval tree for active-at-time queries. Loop windows are decomposed into the chart-time slice for each crossed iteration, and iteration-specific occurrence keys allow ordinary and persistent sounds to replay without scanning the complete event array every 25 ms.

`MetronomeScheduler` is a separate Web Audio look-ahead client of that same playback clock. It derives whole-beat and measure-accent clicks from `TimingMap`, maps them through playback rate and loop iterations, and cancels/rebuilds scheduled sources after seek, timing edits or undo/redo. It does not maintain an independent transport position.

Selection IDs, time-range endpoints, marquee geometry and the cross-project clipboard are transient editor state. Selection IDs are independent of Pixi viewport visibility, and a batch movement gesture snapshots its member IDs at gesture start. The time-range selector scans the complete chart by authoring start time; it replaces the selection and returns to Select without entering document history. Batch movement, cut, paste, mirror, and the restricted multi-selection Inspector action enter the same Immer patch history as single-object edits. Inspector text/number fields are component-local drafts; only a validated Enter/blur submission reaches the store, while batch Inspector fields require an explicit Apply. The store rejects invalid or conflicting batch updates before running one command, and `execute` drops recipes that produce no document patches, so no-op edits do not alter `updatedAt`, history, or dirty state. Ground overlap and mirror calculations are pure core operations; the Pixi layer only supplies visible screen polygons and pointer intent.

The low-frequency editor Zustand store is composed from four slices behind the stable `editorStore.ts` façade: document/difficulty lifecycle, command history, selection/editing session, and playback/timeline preferences. The high-frequency playback-position store is deliberately separate. `App` and `Toolbar` use field-level selectors, while current-time consumers subscribe only in their smallest rendering boundary. The history slice remains the sole permanent document-mutation gateway. Document lifecycle replacement, undo/redo patch application, and snapshot-based gesture preview/cancel are the explicit exceptions; session actions never enter dirty state or history.

## Persistence

The v2 manifest and native `.spc` text are the on-disk source format. Desktop creation makes a fresh named child directory beneath a user-selected parent, and opening selects its fixed `project.ifproj.json`. Desktop saves atomically replace manifest/text files and copy creator audio or PNG/JPEG/WebP jackets into the same directory; browser mode exports a portable v2 envelope without embedding binary resources and uses a separate v2 localStorage key for recovery. Parsing, timing, validation, and native semantics stay in TypeScript; Rust only handles privileged file operations.

Tauri capabilities expose dialog access but do not grant broad frontend filesystem permissions. Custom Rust commands validate explicit project directories and relative chart or asset file names; project writes stay inside the requested project directory.
