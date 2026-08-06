# Editor interaction specification

## Layout

- A startup welcome screen owns new/open/import entry points. New projects choose one initial difficulty and an optional free-form constant.
- The top bar owns project, history, transport, playback rate, existing difficulty tabs, difficulty add/remove actions, snap, and the session-only 0.5–10.0 chart-speed preference.
- The left palette owns mutually exclusive authoring tools.
- The centre is one full-size perspective editor. Six ground lanes and a separately raised sky plane share the same visual depth while retaining distinct judgement lines. At a 16:9 reference size the horizon, SKY line, and ground line sit near 7.5%, 63%, and 88% of the canvas height; the central playable span narrows from about 73% to 14% of canvas width.
- The right inspector edits exact properties and lists validation issues.

## Placement

- Tap/Hold/Lane tools operate on the ground plane. Flick and Field tools operate on the raised sky plane, whose horizontal position maps to `[0, 1]`. The longer purple SKY line echoes the game's two side-input extensions, while placement remains inside the central rational interval.
- Tempo and scroll events can be placed by depth and are displayed in the side event rail; lane events remain on their ground lane.
- Clicking an existing object selects it before placing. While an authoring tool is active, objects on the other plane do not intercept placement; Select mode can hit both planes.
- Placement is snapped through the active tempo map unless snap is disabled. Changing subdivision never moves existing objects.
- New Holds and Fields receive useful default durations and become selected immediately for exact inspector editing.

## Editing and transport

- `V` selects; number keys 1–8 choose authoring tools; Space toggles playback; Delete removes selection; Ctrl+S/Z/Y save and navigate history.
- Playback rate changes the audio clock rate. Player chart speed is a session preference with range 0.5–10.0, step 0.1, and default 2.0; saved positive `scroll-speed` events remain chart data and are integrated into visual distance.
- While paused, the mouse wheel moves by one active subdivision, Shift+wheel moves by one beat, and dragging either judgement line scrubs continuously before optional snap on release.
- Non-positive scroll multipliers are refused with an in-app warning dialog and never enter command history.
- Field boundaries are displayed but centre and width are the editable source values. Centre and width easing are independent.
- Every visible Field segment is clipped independently to the judgement line and horizon, so a group remains visible after an earlier segment ends.
- Difficulty restrictions are warnings. The editor never deletes creative work to enforce an official convention.
- Adding a difficulty copies only the active chart's base BPM, meter, and offset. Removing a difficulty requires confirmation and cannot remove the project's final chart.
