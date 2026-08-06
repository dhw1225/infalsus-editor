# Architecture decision record

## Status

Accepted for milestone 1 on 2026-08-06.

## Decision

The editor is a Tauri 2 desktop application with a React 19/Vite interface and PixiJS 8 WebGL rendering. The application is split into four dependency layers:

1. `src/core`: immutable project types, schema migration, musical and visual timing, pure perspective geometry, sampling, validation, Field interpolation, and experimental SPC conversion.
2. `src/store`: command/history transactions and transient editor state.
3. `src/components` and `src/audio`: React panels, Pixi canvases, and an AudioContext-backed transport.
4. `src-tauri`: narrowly scoped desktop file operations.

Dependencies flow downward only. In particular, core code does not know that a browser, React, or Tauri exists.

## Clock and rendering

When audio is loaded, `AudioContext.currentTime` is the sole playback clock. A render frame asks the transport for current chart time and maps it to screen position. Pausing, seeking, and playback-rate changes establish a new clock anchor; they never add frame deltas to the prior visual position.

The single authoring canvas projects ground and sky objects through one visual timing map. Its pure geometry layer owns locally measured responsive composition ratios, uses the same screen-depth curve for vertical and horizontal projection, and gives the central ground/SKY spans equal width while drawing SKY's side-input line separately. Chart `scroll-speed` events are integrated piecewise, while the session track-speed preference scales that distance without entering project data or command history. Pointer placement first inverts perspective depth to chart time and then applies musical snapping, so rendering and authoring cannot drift onto different timing formulas.

Pixi keeps persistent scene-layer containers for track, grid, bodies, Fields, note heads, events, and overlays. Their transient children are refreshed from chart state and the current Web Audio time; rendering never mutates the chart. Waveform decoding remains available to the audio layer but no waveform is drawn in the perspective editor.

## Persistence

JSON is the source of truth. Desktop saves write temporary sibling files and atomically rename them into place. Browser mode exports a portable bundle and uses localStorage for recovery only. Native `.spc` text is an adapter format and never becomes an in-memory source of truth.

Tauri capabilities expose dialog access but do not grant broad frontend filesystem permissions. Custom Rust commands reject paths inside the researched game installation and validate relative chart file names.
