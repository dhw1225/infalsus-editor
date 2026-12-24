# Mechanics research baseline

This is the original authoring and Demo research log. The [current playtest rules](playtest-mechanics.md) give the newer retail Wiki precedence over Demo build 23040702. That changes the Field timing interpretation, meter limits, score rounding and clear conditions. See [feedback observations](playtest-feedback.md) for the silent frame study and [device research](playtest-devices.md) for the audio sign convention.
In particular the two easing channels drive the **edges** independently. Recompute centre and width afterwards.

## Reference build

- Install observed: `D:\SteamLibrary\steamapps\common\In Falsus Demo`
- Build file date: 2026-05-30
- `Game.dll` SHA-256: `05FDC6FADFBFC6B23F2B550B5C8CE0852ADC2187EBBC9FB7EE643B06FAB3637E`
- `Game.Data.dll` SHA-256: `220EB322B2EEB5543F3CCBDB524E186DB1C41992FA907E8164964975E976751F`

The game directory was inspected read-only. No game files are stored in this repository.

## Evidence table

| Finding                                                      | Confidence                                                   | Basis                                                        |
| ------------------------------------------------------------ | ------------------------------------------------------------ | ------------------------------------------------------------ |
| Player-provided native grammar uses `tap(time,width,key)` and `hold(time,key,width,length)` | Community corroborated                                       | `grammar.txt` and synthetic edge-case fixtures; the non-equal tap width/key mapping is covered by tests |
| Player-provided native grammar uses decimal `chart/bpm` beats, including non-integer values | Community corroborated; runtime meaning unverified           | `grammar.txt` and the supplied chart sample; exact game phase semantics remain open |
| Native `skyarea` shape_l/shape_r represent left/right boundary easing | Community corroborated; runtime meaning unverified           | `grammar.txt` names both shapes and the sample contains asymmetric pairs; editor interpolation follows this mapping |
| The installed Demo contains hashed `sam` files but no plaintext chart fixture was found | Locally confirmed                                            | Read-only directory inspection; no container was copied or unpacked |
| Six ground lanes; side lanes are 0 and 5                     | Locally confirmed                                            | Parser plane mapping and six keyboard input slots            |
| Native `lane(start_time,lane_index,enabled)` rows control per-lane visibility; editor placement remains allowed in OFF spans | Community corroborated; editor behavior chosen for authoring | The supplied community format summary defines the row and its 0/1 state; the editor maps it to `LaneVisibilityEvent` and preserves the visual-only authoring behavior |
| Tap/Hold use start lane plus span, not an end-lane index     | Locally confirmed                                            | Parser and logical lane range calculation                    |
| Any covered key sustains a spanning Hold                     | Locally confirmed + community corroborated                   | Input loop ORs covered lanes; community gameplay guide       |
| Hold may be re-pressed and has no release judgement          | Community corroborated                                       | Community gameplay guide                                     |
| Hold tick interval formula and 249.99 BPM threshold          | Locally confirmed                                            | Logical note event generation IL                             |
| Flick is region intersection plus correct-direction motion in a 50 ms history | Locally confirmed + community corroborated                   | Pointer history and judgement IL; gameplay guide             |
| SkyArea bounds have 0.02 horizontal tolerance                | Locally confirmed                                            | Sky-area judgement bounds                                    |
| SkyArea has 300 ms safety, 2x outside drain, and 500 ms forced miss | Locally confirmed                                        | SkyArea state transition IL                                  |
| SkyArea left/right edges use linear, sine ease-out, and cosine ease-in | Locally confirmed                                    | G206, G250–252 and G3662 in the Demo                         |
| Player chart speed ranges from 0.5 to 10.0 in 0.1 steps and defaults to 2.0 | Locally confirmed + community corroborated                   | Settings slider IL stores 50–1000 in steps of 10 with default 200; community play screen and player settings reports |
| Full-track visual positioning uses a 3.333333334-second scale before speed multiplication | Locally confirmed                                            | `Track` positioning IL                                       |
| Player speed and positive `track()` changes jointly scale visual chart distance | Inferred from local structure                                | Separate player setting, `TrackSpeedChange`, visual-chart-progress fields, and positioning multiplier; exact internal boundary implementation remains obfuscated |
| Ground and sky use distinct judgement transforms             | Locally confirmed                                            | `JUDGEMENT_LINE`, `JUDGEMENT_SKY_START_LINE`, `JUDGEMENT_SKY_END_LINE`, and `JUDGE_SKY` references |
| Ground and central SKY judgement spans are effectively equal (half-widths 0.81173 and 0.811565 scene units); SKY is raised by about 0.469809 scene units | Locally confirmed + official-media corroborated              | Read-only gameplay-scene transforms; official gameplay reel  |
| Physical camera: 36×24 sensor, 20.784610748291016 focal length, Horizontal Gate Fit; effective vertical FOV 51.945° at 16:9, X rotation -24.329996111°; main judgement anchor (961.3745,964.6455), effective floor end (960.1109,113.4592) | Read-only native Camera/Transform metadata + Unity physical-camera semantics + independent gameplay screenshot measurements | `playfield-geometry.md`; replaces earlier screenshot-ratio estimates |
| Four ground lanes span x=-0.8…0.8, width 0.4 each; separate inner side strips are 0.45 units wide around (-0.976316750,0.167085186) and (0.980642468,0.167214423) | User-supplied geometry report | Independent floor/side surfaces preserve actual gaps and small asymmetry |
| Inner side strips have 45° world cross-sections; their projected slopes vary with depth. Outer walls use separate slightly tilted 25×0.375-unit quads | User-supplied geometry report | The old fixed 45.272458° screen-angle compensation has been removed |
| The visible track endpoint is finite: raised SKY and side surfaces remain separated from the ground at the far marker instead of sharing an infinite vanishing point | Locally confirmed + inferred projection composition          | Read-only track end markers and official gameplay reel; editor projection is an independent calibrated reconstruction |
| Tap uses a luminous-edged cyan slab, Hold adds a bright longitudinal core, Flick combines a curved directional body with an angular terminal bar, and SkyArea uses a pale fill with bright inner and purple outer edges | Locally confirmed + official-media corroborated              | Read-only material/mesh characteristics and official gameplay reel; editor visuals are original Pixi geometry and colours |
| Flick width deforms a fixed backing mesh rather than multiplying an unbounded tail; the renderer uses separate Base/Core/Bar layers and short/long backing variants | Locally confirmed | Read-only `FlickNoteV3` metadata plus temporary Texture2D inventory; no extracted artifact is retained in the repository |

## Temporary gameplay-material inspection

After explicit project-owner approval, the hashed Addressables bundles were decoded read-only with UnityPy 1.25.3 into a system temporary directory. The game install was not modified, the temporary pixels are research-only, and no decoded Texture2D, Sprite, Mesh, Material or Shader is copied into the editor repository. The repository retains only the generic inventory helper and the following structural observations used for an independent redraw:

- Tap/floor-note atlases (`notes_track_matid_floornote_AlbedoTransparency`, 2048²) use a dark cyan inset, a white/cyan layered rim and a narrow longitudinal highlight; the span variant separates its cap and fill treatment.
- Hold atlases separate Floor/Wall, highlight/boost, emission, normal and metallic-smoothness maps. The visible structure is two luminous side rails around darker channels, a central spine and repeated transverse scan lines.
- Flick material is explicitly split into `FlickNote-Base`, `FlickNote-Core` (both 2048×128) and `FlickNote-Bar` (64×128), with short/right variants and a 2048² `flickv5` atlas. Its readable silhouette is angular/chamfered rather than a single curved ribbon.
- Track material separates floor, wall, wall-highlight, SKY-lane and edge-glow maps. The outer edge is a stack of a dark groove, several narrow rails, a coloured band and a pale emissive core, while the floor carries sparse triangular/dot structure.

These are relationships between layers, not copied UVs, pixel data or shader parameters. The implementation reproduces them with new Pixi Graphics/Mesh geometry and scene-owned uniforms.

## Public-frame colour calibration

The visual palette was measured from the official Steam gameplay still at its published 1920×1080 resolution. `tools/measure-public-visual-reference.ps1` samples every second pixel inside normalized rectangles, reports the per-channel median, and separately reports the median of the brightest chromatic decile. This makes the calibration repeatable without committing the source JPEG.

| Region `(left, top, right, bottom)` | Composite median | Chromatic emissive median |
| --- | --- | --- |
| background `(0.43, 0.04, 0.49, 0.10)` | `#0d0d10` | — |
| floor near `(0.62, 0.69, 0.70, 0.84)` | `#263640` | `#8ac4c4` |
| floor far `(0.51, 0.17, 0.56, 0.27)` | `#1c2b3b` | `#5c93b8` |
| left near `(0.13, 0.76, 0.22, 0.90)` | `#262842` | `#c8b7f5` |
| left far `(0.39, 0.23, 0.43, 0.34)` | `#3f3e74` | `#8767ed` |
| right near `(0.80, 0.76, 0.89, 0.90)` | `#421a38` | `#f4bac2` |
| right far `(0.61, 0.23, 0.67, 0.34)` | `#361332` | `#5a3658` |
| SKY surface `(0.34, 0.39, 0.47, 0.56)` | `#3d3f6e` | `#6d5dba` |
| cyan edge `(0.49, 0.60, 0.57, 0.90)` | — | `#c3fef9` |
| lavender edge `(0.46, 0.24, 0.51, 0.58)` | — | `#a280f4` |
| rose edge `(0.70, 0.42, 0.84, 0.72)` | — | `#79486a` |

JPEG frames contain only the final composite, not source-material alpha. Surface, pattern and glow opacity are therefore independent inferred calibration values (`0.96`, `0.92`, `0.22`, `0.085`, `0.18`, with `0.075` scan bands), chosen to reproduce the measured composite over the editor background. They are not claimed to be original game material parameters.

The optional atmosphere bitmap in the workspace is a newly generated, abstract triangular-grid/noise texture. It was produced without an official reference input and contains no captured game pixels, HUD, logo, text, extracted texture, mesh or shader. All track surfaces and note materials remain original parameterized Mesh/Graphics implementations.

## Sampling

For the active BPM at a note's start:

```text
tickMs = BPM < 249.99 ? 30000 / BPM : 60000 / BPM
```

A Hold has a head sample, interval samples, and an exact tail sample when the final remainder is at least 2 ms. A SkyArea segment starts at the first interval and uses the same tail rule. Connected SkyArea segment boundaries are deduplicated by the editor preview.

## Judgement windows

Edges are inclusive. A fresh ground press more than 100 ms early and at most 150 ms early consumes a head as BREAK.
Flick motion evidence can outlast the original sample. See the detailed report for expiry, interruption and recovery.

| Category |  Ground |   Flick and Field entry |
| -------- | ------: | ------: |
| EXACT Shiny (Exact+) |  ±25 ms |  ±50 ms |
| EXACT Perfect |  ±50 ms | ±100 ms |
| Near     | ±100 ms | ±200 ms |

## Sources

- Community gameplay guide: <https://wikiwiki.jp/infalsus/%E6%A5%BD%E6%9B%B2%E3%83%97%E3%83%AC%E3%82%A4>
- Community terminology: <https://wikiwiki.jp/infalsus/%E7%94%A8%E8%AA%9E%E9%9B%86>
- Community player settings example: <https://weien-l-website.com/diary/post/d20260311/>
- Official gameplay reel: <https://infalsus.lowiro.com/video/rhythm-gameplay.mp4>
- Official Steam gameplay still used for colour sampling: <https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/3971950/5391077a0a0b2ad70613f0196feb4f8be8f18468/ss_5391077a0a0b2ad70613f0196feb4f8be8f18468.1920x1080.jpg>
- ArcCreate interaction reference: <https://github.com/Arcthesia/ArcCreate>

## Geometry report interpretation

The 2026-09-06 supplied report is summarized in `playfield-geometry.md`, including independent reference pixels. Its Euler text says Z rotation while its explicit matrix and sample projections imply X rotation; the tested matrix is authoritative for this reconstruction. The permanent SKY backdrop and material colours/patterns/fade remain editor choices. Runtime motion uses a 20.181811333-unit distance; static lane geometry remains approximately 24 units long.
