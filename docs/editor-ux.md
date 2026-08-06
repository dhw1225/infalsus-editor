# Editor interaction specification

## Layout

- A startup welcome screen owns new/open/import entry points. New projects choose one initial difficulty and an optional free-form constant.
- The top bar owns project, history, transport, playback rate, existing difficulty tabs, difficulty add/remove actions, snap, visual speed, and preview visibility.
- The left palette owns mutually exclusive authoring tools.
- The centre is split into an optional perspective preview and a primary timeline. The timeline shows a continuous sky pane and six discrete ground lanes against one vertical time axis.
- The right inspector edits exact properties and lists validation issues.

## Placement

- Tap/Hold/Lane tools operate only in the ground pane. The clicked column selects the lane.
- Flick and Field tools operate only in the sky pane. Horizontal position maps to `[0, 1]`.
- Tempo and scroll events can be placed across the shared timeline.
- Placement is snapped through the active tempo map unless snap is disabled. Changing subdivision never moves existing objects.
- New Holds and Fields receive useful default durations and become selected immediately for exact inspector editing.

## Editing and transport

- `V` selects; number keys 1–8 choose authoring tools; Space toggles playback; Delete removes selection; Ctrl+S/Z/Y save and navigate history.
- Playback rate changes the audio clock rate. Visual speed changes only the visible time span. Saved `scroll-speed` events remain chart data.
- Field boundaries are displayed but centre and width are the editable source values. Centre and width easing are independent.
- Difficulty restrictions are warnings. The editor never deletes creative work to enforce an official convention.
- Adding a difficulty copies only the active chart's base BPM, meter, and offset. Removing a difficulty requires confirmation and cannot remove the project's final chart.
