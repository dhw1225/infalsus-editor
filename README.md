# In Falsus Chart Studio

An unofficial, local-first Windows chart editor inspired by the keyboard-and-mouse play style of **In Falsus**. The editor uses an original visual skin and a documented, versioned JSON project format. It does not contain or redistribute game assets.

## Current milestone

The repository implements the first authoring milestone:

- projects with one to four creator-selected difficulties, atomic desktop saves, and browser-portable fallback exports;
- BPM-aware snapping, audio transport, and a single interactive perspective track with game-style session speed;
- Tap, Hold, left/right Flick, and segmented Field authoring directly on separated ground/sky perspective planes;
- hold/field sampling previews, difficulty validation, undo/redo, autosave recovery;
- an isolated experimental `.spc` parser/exporter using synthetic fixtures only.

Gameplay scoring and exact input simulation are deliberately deferred to the second milestone.

## Development

Requirements for the web/core workflow are Node.js 22+ and pnpm. Tauri desktop builds additionally require the current stable Rust toolchain, WebView2, and the Microsoft C++ build tools.

The reference workstation is verified with Node.js 24.19.0 LTS, pnpm 11.16.0, and Rust/Cargo 1.97.1 stable.

```powershell
pnpm install
pnpm test
pnpm dev
```

For a desktop build:

```powershell
pnpm tauri dev
pnpm tauri build
```

`pnpm tauri build` produces the standalone executable plus NSIS and MSI bundles under `src-tauri/target/release/` (the build directory is intentionally ignored by version control).

## Project format

A shareable project is a normal directory containing `project.ifproj.json`, one to four selected `charts/*.ifchart.json` files, and creator-provided files under `assets/`. Each chart stores its difficulty and a free-form, optional level/constant label. Desktop imports copy creator audio into that directory through a restricted Rust command; reads and writes inside the game installation are rejected. See `docs/chart-format.md` for the normative schema.

## Disclaimer

This is an independent community tool. It is not affiliated with or endorsed by lowiro or the developers of In Falsus. Users are responsible for the rights to music and artwork they import. No open-source licence has been selected yet.
