# Project and chart format v1

## Layout

```text
project-folder/
├── project.ifproj.json
├── charts/
│   ├── minimal.ifchart.json
│   ├── evolved.ifchart.json
│   ├── ultimate.ifchart.json
│   └── forbidden.ifchart.json
└── assets/
    ├── creator-audio.ogg
    └── creator-jacket.png
```

All paths in the manifest are relative to the project directory. Paths containing traversal components are invalid. The desktop application refuses to save inside the researched game installation.

## Numeric rules

- `timeUs`, durations, IDs derived from native timestamps, BPM fixed point, and scroll fixed point are safe JSON integers.
- `bpmMicro` stores BPM multiplied by 1,000,000.
- `multiplierMicro` stores a scroll multiplier multiplied by 1,000,000.
- Sky positions are reduced rational objects: `{ "numerator": 1, "denominator": 3 }`.
- The visible sky interval is `[0, 1]`. A note is valid when `center ± width / 2` remains inside it.

## Manifest

`ProjectManifestV1` contains `schemaVersion`, a stable project UUID, metadata, creator-owned asset references, and one chart reference per difficulty. Manifest timestamps use ISO 8601 strings.

## Chart

`ChartV1` contains:

- `difficulty`: `minimal`, `evolved`, `ultimate`, or `forbidden`;
- `baseTiming`: fixed-point BPM, meter, and the chart time corresponding to beat zero;
- `events`: tempo, scroll-speed, and lane-visibility events;
- `notes`: the discriminated `tap`, `hold`, `flick`, and `field` union;
- optional `native`: unsupported SPC source lines and adapter version information.

Ground notes store `laneStart` plus `laneSpan`. Side lanes 0 and 5 have span 1. A Field is a group containing ordered segments; each segment owns start/end centre and width plus independent easing modes.

## Evolution

Readers must inspect `schemaVersion` before accessing data. Future migrations produce a new valid object and never mutate the source object. Unknown native text is not silently discarded, but its presence makes native export explicitly experimental.

