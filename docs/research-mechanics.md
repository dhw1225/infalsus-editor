# Mechanics research baseline

## Reference build

- Install observed: `D:\SteamLibrary\steamapps\common\In Falsus Demo`
- Build file date: 2026-05-30
- `Game.dll` SHA-256: `05FDC6FADFBFC6B23F2B550B5C8CE0852ADC2187EBBC9FB7EE643B06FAB3637E`
- `Game.Data.dll` SHA-256: `220EB322B2EEB5543F3CCBDB524E186DB1C41992FA907E8164964975E976751F`

The game directory was inspected read-only. No game files are stored in this repository.

## Evidence table

| Finding | Confidence | Basis |
|---|---|---|
| Six ground lanes; side lanes are 0 and 5 | Locally confirmed | Parser plane mapping and six keyboard input slots |
| Tap/Hold use start lane plus span, not an end-lane index | Locally confirmed | Parser and logical lane range calculation |
| Any covered key sustains a spanning Hold | Locally confirmed + community corroborated | Input loop ORs covered lanes; community gameplay guide |
| Hold may be re-pressed and has no release judgement | Community corroborated | Community gameplay guide |
| Hold tick interval formula and 249.99 BPM threshold | Locally confirmed | Logical note event generation IL |
| Flick is region intersection plus correct-direction motion in a 50 ms history | Locally confirmed + community corroborated | Pointer history and judgement IL; gameplay guide |
| Field bounds have 0.02 horizontal tolerance | Locally confirmed | Sky-area judgement bounds |
| Field has 300 ms safety, 2x outside drain, and 500 ms forced miss | Locally confirmed | Field state transition IL |
| Field centre/width use linear, sine ease-out, and cosine ease-in | Locally confirmed | Interpolation IL |
| Extra Flick raw values and BPM v3 mode naming | Unverified naming | Values exist, but public names are absent after obfuscation |

## Sampling

For the active BPM at a note's start:

```text
tickMs = BPM < 249.99 ? 30000 / BPM : 60000 / BPM
```

A Hold has a head sample, interval samples, and an exact tail sample when the final remainder is at least 2 ms. A Field segment starts at the first interval and uses the same tail rule. Connected Field segment boundaries are deduplicated by the editor preview.

## Judgement windows reserved for milestone 2

| Category | Ground | Flick |
|---|---:|---:|
| Exact+ | ±25 ms | ±50 ms |
| Exact | ±50 ms | ±100 ms |
| Near | ±100 ms | ±200 ms |

## Sources

- Community gameplay guide: <https://wikiwiki.jp/infalsus/%E6%A5%BD%E6%9B%B2%E3%83%97%E3%83%AC%E3%82%A4>
- Community terminology: <https://wikiwiki.jp/infalsus/%E7%94%A8%E8%AA%9E%E9%9B%86>
- ArcCreate interaction reference: <https://github.com/Arcthesia/ArcCreate>

