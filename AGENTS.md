# Repository guidance

## Safety and intellectual-property boundary

- `D:\SteamLibrary\steamapps\common\In Falsus Demo` and every other game installation are permanently read-only research inputs.
- Never modify, patch, inject into, launch, automate, or copy files from the game installation as part of this repository's build or test flow.
- Never commit or distribute official audio, artwork, charts, assemblies, shaders, fonts, or extracted resources.
- Synthetic fixtures and original visual assets are required for tests and demonstrations.
- Behavioural compatibility is unofficial. Never describe the project as endorsed by lowiro or the game developers.
- Do not copy GPL code from ArcCreate or any other reference project. Interaction ideas may be studied and reimplemented independently.

## Architecture invariants

- `src/core` is pure TypeScript. It must not import React, PixiJS, Zustand, browser globals, or Tauri APIs.
- Document mutations go through the command/history layer in `src/store`; components must not mutate chart objects directly.
- Web Audio's clock is the playback source of truth. Rendering code derives positions from the current playback time and must not accumulate frame deltas.
- Tauri/Rust owns privileged filesystem access only. Chart parsing, timing, validation, and simulation remain in TypeScript.
- Native `.spc` support stays isolated in `src/core/spc.ts`; unknown or unsupported data must produce warnings rather than silent loss.
- Persist times as integer microseconds and sky coordinates as rational numbers. Floating-point values may be used only for rendering/calculation boundaries.

## Workflow

- Use `pnpm test` for core and component tests and `pnpm build` for the production frontend.
- Run `cargo test --manifest-path src-tauri/Cargo.toml` when a Rust toolchain is available.
- Run `pnpm test:e2e` before UI releases when a Playwright browser is installed.
- Update the research evidence table whenever game-derived behaviour changes. Mark every claim as locally confirmed, community corroborated, inferred, or unverified.
- Keep user projects and autosaves out of the repository.

