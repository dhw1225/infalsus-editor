# Roadmap and acceptance criteria

See `implementation-status.md` for the exact delivered/deferred boundary of the current build.

## Milestone 1 — Authoring

1. Project shell, audio transport, perspective tempo grid, snap, save/load, undo/redo.
2. Ground Tap and Hold with lane span editing and sampling markers.
3. Left/right Flick with normalized position and width.
4. Segmented SkyArea groups with independent left/right boundary easing.
5. Autosave recovery, validation, keyboard shortcuts, performance pass, Windows packaging.
6. Native `.spc` text storage/import, v2 portable envelope, compatibility warnings, and a report based only on synthetic fixtures.

Done means a creator can import their own audio, chart every supported note/control type directly in the perspective view, preview at different playback and chart speeds, save/reopen without semantic loss, and see actionable validation warnings.

## Editor UI 2.0 — Authoring workspace

The [workspace redesign](editor-ui-2.md) separates project actions, transport, placement tools, timing and properties. Both the regular and immersive layouts remain editable. The [workspace boundary](architecture.md#playtest-boundary) isolates the play surface. Panel sizes stay in application preferences.

## Milestone 2 — Play simulation

Implemented in the [playtest workspace](playtest-architecture.md). F9 opens a chart snapshot with manual, assisted and demonstration modes. Timestamped input, independent Ground, Hold, Flick and Field rules, calibration and input replay support the [creator workflow](playtest-user-guide.md). Only a single whole-chart playthrough opens the final overview. Short sections return to practice and can be inspected on demand.

The [setup timeline](playtest-user-guide.md#练难段) supports direct seeking, A/B dragging, note jumps, zoom and repeat. The same camera previews the selected start before playback.

[Rule evidence](playtest-mechanics.md), [visual checks](playtest-feedback.md), [regression coverage](playtest-testing.md) and [performance measurements](playtest-performance.md) are separate so a future version change can be traced to the relevant implementation and test.

The [66-target input drill](../tests/fixtures/edge-drills.spc) exercises alternating S/D handoffs, Flicks that extend beyond a narrow Field, fast traversals, discontinuous joins and dense directional changes. Both assisted guides are sampled back through the manual engine in tests. Live input repair includes high-rate batches, individual rounding residues and a final delivery margin.

### Remaining verification

- Recheck conventions where the retail Wiki is silent, especially simultaneous overlapping notes, interruptible holds, moving Field boundaries, control sensitivity and ambiguous clear conditions.
- Record physical keyboard rollover, speaker and display latency, mixed-DPI window changes and sustained high-polling mouse input in WebView2. The device report separates idle gaps and reports active intervals above 8 ms. Consider a native input bridge only if repeatable gaps affect actual judgement. Simulation stays in TypeScript.
