# Mechanics research baseline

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
| SkyArea centre/width use linear, sine ease-out, and cosine ease-in | Locally confirmed                                        | Interpolation IL                                             |
| Player chart speed ranges from 0.5 to 10.0 in 0.1 steps and defaults to 2.0 | Locally confirmed + community corroborated                   | Settings slider IL stores 50–1000 in steps of 10 with default 200; community play screen and player settings reports |
| Full-track visual positioning uses a 3.333333334-second scale before speed multiplication | Locally confirmed                                            | `Track` positioning IL                                       |
| Player speed and positive `track()` changes jointly scale visual chart distance | Inferred from local structure                                | Separate player setting, `TrackSpeedChange`, visual-chart-progress fields, and positioning multiplier; exact internal boundary implementation remains obfuscated |
| Ground and sky use distinct judgement transforms             | Locally confirmed                                            | `JUDGEMENT_LINE`, `JUDGEMENT_SKY_START_LINE`, `JUDGEMENT_SKY_END_LINE`, and `JUDGE_SKY` references |
| Ground and central SKY judgement spans are effectively equal (half-widths 0.81173 and 0.811565 scene units); SKY is raised by about 0.469809 scene units | Locally confirmed + official-media corroborated              | Read-only gameplay-scene transforms; official gameplay reel  |
| At 16:9 the composition is approximately: horizon 7.5% height, SKY judgement 63%, ground judgement 88%, near track width 73%, and horizon track width 14% | Locally confirmed + official-media corroborated              | Read-only scene pitch/track markers, measured against the 1600×900 official gameplay reel; screen ratios are responsive approximations |
| The ground cross-section is four flat centre lanes between about ±0.8117 scene units plus two separately sloped side lanes; their outer edges reach about ±1.1361 and rise about 0.3275 units | Locally confirmed + official-media corroborated              | Read-only judgement meshes/transforms and official gameplay reel |
| The visible track endpoint is finite: raised SKY and side surfaces remain separated from the ground at the far marker instead of sharing an infinite vanishing point | Locally confirmed + inferred projection composition          | Read-only track end markers and official gameplay reel; editor projection is an independent calibrated reconstruction |
| Tap uses a luminous-edged cyan slab, Hold adds a bright longitudinal core, Flick combines a curved directional body with an angular terminal bar, and SkyArea uses a pale fill with bright inner and purple outer edges | Locally confirmed + official-media corroborated              | Read-only material/mesh characteristics and official gameplay reel; editor visuals are original Pixi geometry and colours |
| Flick width deforms a fixed backing mesh rather than multiplying an unbounded tail; the renderer uses short/long backing textures split at normalized width 0.49 plus separate standard mesh renderers | Locally confirmed                                            | Read-only `FlickNoteV3` field metadata and IL from the hashed local `Game.dll`; no mesh or texture was copied or unpacked |

## Sampling

For the active BPM at a note's start:

```text
tickMs = BPM < 249.99 ? 30000 / BPM : 60000 / BPM
```

A Hold has a head sample, interval samples, and an exact tail sample when the final remainder is at least 2 ms. A SkyArea segment starts at the first interval and uses the same tail rule. Connected SkyArea segment boundaries are deduplicated by the editor preview.

## Judgement windows reserved for milestone 2

| Category |  Ground |   Flick |
| -------- | ------: | ------: |
| Exact+   |  ±25 ms |  ±50 ms |
| Exact    |  ±50 ms | ±100 ms |
| Near     | ±100 ms | ±200 ms |

## Sources

- Community gameplay guide: <https://wikiwiki.jp/infalsus/%E6%A5%BD%E6%9B%B2%E3%83%97%E3%83%AC%E3%82%A4>
- Community terminology: <https://wikiwiki.jp/infalsus/%E7%94%A8%E8%AA%9E%E9%9B%86>
- Community player settings example: <https://weien-l-website.com/diary/post/d20260311/>
- Official gameplay reel: <https://infalsus.lowiro.com/video/rhythm-gameplay.mp4>
- ArcCreate interaction reference: <https://github.com/Arcthesia/ArcCreate>
