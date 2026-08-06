# Editor interaction specification

## Layout

- A startup welcome screen owns new/open/import entry points. New projects choose one initial difficulty and an optional free-form constant.
- The top bar owns project, history, transport, playback rate, existing difficulty tabs, difficulty add/remove actions, snap, and the session-only 0.5–10.0 chart-speed preference.
- The left palette owns mutually exclusive authoring tools.
- The centre is one full-size perspective editor. Lanes 1–4 form a flat blue floor; lanes 0 and 5 are wider sloped side surfaces highlighted in lavender and rose. SKY is an independently raised plane, and its finite far edge remains visibly above the ground instead of merging with it.
- The right inspector edits exact properties and lists validation issues.

## Placement

- Tap/Hold/Lane tools operate on the three-part ground cross-section. Clicking either sloped side directly selects lane 0/5; centre clicks select lanes 1–4. Flick and Field tools operate on the raised SKY plane, whose horizontal position maps to `[0, 1]`. The longer purple SKY judgement line extends beyond the interactive central interval.
- Tempo and scroll events can be placed by depth and are displayed in the side event rail; lane events remain on their ground lane.
- Left-clicking an existing object always selects it before placing, regardless of the active authoring tool. Heads and event markers take precedence over Hold/Field bodies; empty surface clicks perform placement. Right-click bypasses object hits and force-places with the active non-selection tool; the browser context menu is suppressed over the editor.
- Placement is snapped through the active tempo map unless snap is disabled. Changing subdivision never moves existing objects.
- New Holds, Fields, and appended Field segments default to one BPM-aware beat (one quarter note) and become selected immediately for exact inspector editing.

## Editing and transport

- 谱面预览无论是否导入歌曲都统一使用 Web Audio 时钟。普通地面/侧边 Tap、Flick、Sky/Field 起始音分别从本机 `key-sounds` 资源加载；Hold/Field 使用独立可循环长音，持续判定点使用 `basic_tick`。播放倍率只改变声音到达速度，不改变资源本身的音高和长度。
- 右上角“按键音”滑条范围为 0–100%，默认 70%，调节后立即生效并作为本机偏好保存；它不影响歌曲音量，也不写入工程或谱面文件。资源优先使用 OGG，缺失时回退到 WAV。

- `V` selects; number keys 1–8 choose authoring tools; Space toggles playback; Delete removes selection; Ctrl+S/Z/Y save and navigate history.
- Playback rate changes the audio clock rate. Player chart speed is a session preference with range 0.5–10.0, step 0.1, and default 2.0; saved positive `scroll-speed` events remain chart data and are integrated into visual distance.
- While paused, the mouse wheel moves by one active subdivision, Shift+wheel moves by one beat, and dragging either judgement line scrubs continuously before optional snap on release.
- A selected Tap, Hold, Flick, or Field can be dragged in time and horizontally. Ground notes preserve their span while crossing legal lanes; Flick and whole Field chains remain inside SKY. A drag is previewed live and committed as one undoable command, while Escape cancels it.
- Up/Down move the selected note through time and Left/Right move it across lanes or SKY. Snapped time movement visits adjacent subdivision lines, including repeated movement before zero; unsnapped movement is frame-driven and continuous. Playback permits selection but blocks note transforms.
- Selected Flicks expose left/right width handles. A selected Field segment exposes independent left/right handles at its start and end; dragging one edge fixes the opposite edge, updates centre and width together, and never propagates geometry across a Field join.
- Non-positive scroll multipliers are refused with an in-app warning dialog and never enter command history.
- Hold and Field-segment duration inspectors expose synchronized positive beat and millisecond inputs. Beat input accepts integers, decimals, and fractions such as `11/4`, and displayed values normalize microsecond-rounding noise back to musical fractions. Integer microseconds remain authoritative, so later BPM edits change the displayed beat count without retiming existing notes.
- Field boundaries are displayed but centre and width are the editable source values. Centre and width easing are independent. Adjacent segments remain contiguous in time while each side of a join owns independent centre and width values; resizing a segment shifts the suffix without changing later segment durations.
- Hold and Field sampling/control points appear only while the object is hovered or selected; the default view keeps the gameplay-style visual uncluttered.
- Every visible Field segment is clipped independently to the judgement line and horizon, so a group remains visible after an earlier segment ends.
- Difficulty restrictions are warnings. The editor never deletes creative work to enforce an official convention.
- Adding a difficulty copies only the active chart's base BPM, meter, and offset. Removing a difficulty requires confirmation and cannot remove the project's final chart.
