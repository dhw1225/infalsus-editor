# Architecture decision record

## Status

Accepted for milestone 1 on 2026-08-06.

## Decision

The editor is a Tauri 2 desktop application with a React 19/Vite interface and PixiJS 8 WebGL rendering. The application is split into four dependency layers:

1. `src/core`: immutable project types, schema migration, timing, sampling, validation, Field interpolation, and experimental SPC conversion.
2. `src/store`: command/history transactions and transient editor state.
3. `src/components` and `src/audio`: React panels, Pixi canvases, and an AudioContext-backed transport.
4. `src-tauri`: narrowly scoped desktop file operations.

Dependencies flow downward only. In particular, core code does not know that a browser, React, or Tauri exists.

## Clock and rendering

When audio is loaded, `AudioContext.currentTime` is the sole playback clock. A render frame asks the transport for current chart time and maps it to screen position. Pausing, seeking, and playback-rate changes establish a new clock anchor; they never add frame deltas to the prior visual position.

The authoring canvas renders only events intersecting its visible time interval. Waveform decoding and down-sampling run outside the render loop. A future large-chart worker may build interval indices without changing the public chart model.

## Persistence

JSON is the source of truth. Desktop saves write temporary sibling files and atomically rename them into place. Browser mode exports a portable bundle and uses localStorage for recovery only. Native `.spc` text is an adapter format and never becomes an in-memory source of truth.

Tauri capabilities expose dialog access but do not grant broad frontend filesystem permissions. Custom Rust commands reject paths inside the researched game installation and validate relative chart file names.

