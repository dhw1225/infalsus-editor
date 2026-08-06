# Roadmap and acceptance criteria

See `implementation-status.md` for the exact delivered/deferred boundary of the current build.

## Milestone 1 — Authoring

1. Project shell, audio transport, perspective tempo grid, snap, save/load, undo/redo.
2. Ground Tap and Hold with lane span editing and sampling markers.
3. Left/right Flick with normalized position and width.
4. Segmented Field groups with independent left/right boundary easing.
5. Autosave recovery, validation, keyboard shortcuts, performance pass, Windows packaging.
6. Native `.spc` text storage/import, v2 portable envelope, compatibility warnings, and a report based only on synthetic fixtures.

Done means a creator can import their own audio, chart every supported note/control type directly in the perspective view, preview at different playback and chart speeds, save/reopen without semantic loss, and see actionable validation warnings.

## Milestone 2 — Play simulation

- Timestamp keyboard and pointer samples against the audio clock.
- Implement ground and Flick judgement windows, Hold/Field tick states, score categories, offset calibration, practice loops, and results.
- Measure browser pointer delivery. Add Windows Raw Input only if event gaps exceed 8 ms under a high-polling-rate mouse test.

## Milestone 3 — Expansion

- Cross-platform validation, skins made only from user/original resources, macros, richer native compatibility, and optional community workflows.
