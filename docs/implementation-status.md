# Implementation status — 2026-08-07

## Delivered

- Tauri 2 / React 19 / TypeScript / Vite / PixiJS 8 desktop shell;
- v2 project manifest plus native UTF-8 chart text at `<difficulty>.spc` beside the manifest;
- native parser/exporter for chart, bpm, track, tap, hold, flick and skyarea;
- exact decimal `beats` Rational storage, microsecond time persistence, deterministic Field group IDs, and left/right Field boundary easing;
- unknown and invalid native rows retained with warnings;
- welcome-page `.spc/.txt` import that creates a new project after difficulty/level selection;
- manifest editor extensions for offset and lane visibility, excluded from native text with save warnings;
- browser `infalsus-portable-v2` envelope and atomic desktop text saves;
- no old JSON chart migration and no `sam` container support;
- Tap, Hold, Flick, segmented Field, BPM, Track, audio transport, validation, undo/redo and autosave recovery.

## Current verification

- `pnpm test`: 59 deterministic TypeScript tests passed;
- `pnpm build`: production frontend build passed;
- `cargo test --manifest-path src-tauri/Cargo.toml`: 3 Rust tests passed;
- Playwright: 7 Chromium flows pass, including synthetic native import, portable reopen, warning persistence, and explicit `sam` rejection.
