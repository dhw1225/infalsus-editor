# Editor interaction specification

## Layout

- A startup welcome screen owns new/open/import entry points. New desktop projects require a non-empty project name, choose one initial difficulty and an optional free-form constant, then create a fresh named child folder under a selected parent. Native import follows the same creation flow. Opening selects `project.ifproj.json` rather than a directory.
- The top bar owns new/save/portable import, audio and PNG/JPEG/WebP jacket import, history, transport, a custom 0.01–9.99 playback-rate input, existing difficulty tabs, difficulty add/remove actions, snap, and the session-only 0.5–10.0 chart-speed preference. Playback rate is rounded half-up to two decimals on Enter/blur; invalid text restores the last valid value. It has no second desktop-open action.
- The left palette owns mutually exclusive authoring tools.
- The centre is one full-size perspective editor. Lanes 1–4 form a flat blue floor; lanes 0 and 5 are wider sloped side surfaces highlighted in lavender and rose. SKY is an independently raised plane, and its finite far edge remains visibly above the ground instead of merging with it.
- The right inspector edits exact properties and lists validation issues.

## Placement

- Tap/Hold/visual-lane tools operate on the three-part ground cross-section. Clicking either sloped side directly selects lane 0/5; centre clicks select lanes 1–4. Flick and Field tools operate on the raised SKY plane, whose horizontal position maps to `[0, 1]`. The longer purple SKY judgement line extends beyond the interactive central interval.
- Tempo and scroll events are displayed in separate side-event rails. Visual-lane events retain their target-lane X position, while all three marker centres use the same neutral GROUND time baseline as a central Tap. Captions are centred above their time diamonds so simultaneous-event text does not run into adjacent markers or notes.
- Visual-lane events are an editor-only extension: lanes start visible, an OFF/ON state applies from its event time until the next event on that lane, and OFF spans are dimmed below the note layers. They never prevent note placement and are omitted from native SPC output.
- Left-clicking an existing object always selects it before placing, regardless of the active authoring tool. Heads and event markers take precedence over Hold/Field bodies; empty surface clicks perform placement. Right-click can force-place overlapping SKY notes, but never bypasses ground-note overlap protection. The browser context menu is suppressed over the editor.
- Placement is snapped through the active tempo map unless snap is disabled. The UI names internal beat subdivisions as standard note values (`1 → 4分音`, `2 → 8分音`, `4 → 16分音`); changing subdivision never moves existing objects.
- New Holds, Fields, and appended Field segments default to one BPM-aware beat (one quarter note) and become selected immediately for exact inspector editing.

## Editing and transport

- `V` selects; number keys 1–8 choose authoring tools; Space toggles playback; Delete removes selection; Ctrl+S/Z/Y save and navigate history. Ctrl+C/X/V copy, cut and paste the current note/event selection through a session clipboard; pasted objects align their earliest time to the playhead and receive fresh IDs. `M` mirrors an all-note selection around the track centre.
- Empty-space dragging with the Select tool draws a screen-space marquee. It selects every visible note body/head and control-event marker it intersects; Ctrl+click toggles objects and Ctrl+marquee adds to the selection. Any canvas selection gesture pauses Web Audio first and synchronizes the playhead.
- Playback rate changes the audio clock rate. Persistent Field audio uses a 0.60 per-kind gain before the user's global key-sound volume. Player chart speed is a session preference with range 0.5–10.0, step 0.1, and default 2.0; saved positive `scroll-speed` events remain chart data and are integrated into visual distance.
- While paused, wheel-up moves forward and wheel-down moves backward by one active subdivision; Shift+wheel uses one beat. Dragging either judgement line scrubs continuously before optional snap on release.
- Selected notes and control events move through time as one group while preserving their relative timing. Ground notes and visual-lane events share a clamped integer-lane horizontal domain; pure SKY selections use a shared rational translation. Horizontal input is silently ignored for mixed ground/SKY selections and selections containing tempo or scroll events. A drag is previewed live and committed as one undoable command, while Escape cancels it.
- Up/Down move the selection through time and Left/Right apply the same horizontal rules. Snapped time movement visits adjacent subdivision lines, including repeated movement before zero; unsnapped movement is frame-driven and continuous. If playback was restarted with an existing selection, mutation shortcuts are ignored until playback pauses.
- Ground Tap/Hold occupancy cannot overlap on intersecting lanes. Holds occupy a half-open `[start, end)` interval, so an object may begin exactly at a Hold tail. This rule applies to placement, exact inspector edits, movement, paste and mirror; imported conflicts remain visible as validation warnings. SKY note combinations may overlap.
- Selected Flicks expose left/right width handles. A selected Field segment exposes independent left/right handles at its start and end; dragging one edge fixes the opposite edge, updates centre and width together, and never propagates geometry across a Field join.
- Non-positive scroll multipliers are refused with an in-app warning dialog and never enter command history.
- Hold and Field-segment duration inspectors expose synchronized positive beat and millisecond inputs. Beat input accepts integers, decimals, and fractions such as `11/4`, and displayed values normalize microsecond-rounding noise back to musical fractions. Integer microseconds remain authoritative, so later BPM edits change the displayed beat count without retiming existing notes.
- Field boundaries are displayed with centre/width values for editing, but interpolation follows the native left/right boundary semantics. Each Field segment owns independent left and right easing; adjacent segments remain contiguous in time while each side of a join owns independent endpoint geometry. Resizing a segment shifts the suffix without changing later segment durations.
- Hold and Field sampling/control points appear only while the object is hovered or selected; the default view keeps the gameplay-style visual uncluttered.
- Every visible Field segment is clipped independently to the judgement line and horizon, so a group remains visible after an earlier segment ends.
- Difficulty restrictions are warnings. The editor never deletes creative work to enforce an official convention.
- Adding a difficulty copies only the active chart's base BPM, native beats, and offset. Removing a difficulty requires confirmation and cannot remove the project's final chart. Native chart import always creates a new project after the user selects difficulty and level.
