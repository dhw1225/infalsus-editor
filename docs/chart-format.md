# Project and chart format v1

## Layout

```text
project-folder/
├── project.ifproj.json
├── charts/
│   ├── minimal.ifchart.json      (if selected)
│   └── ultimate.ifchart.json     (if selected)
└── assets/
    ├── creator-audio.ogg
    └── creator-jacket.png
```

All paths in the manifest are relative to the project directory. Paths containing traversal components are invalid. The desktop application refuses to save inside the researched game installation.

## Numeric rules

- `timeUs`, durations, IDs derived from native timestamps, BPM fixed point, and scroll fixed point are safe JSON integers.
- `bpmMicro` stores BPM multiplied by 1,000,000.
- `multiplierMicro` stores a strictly positive scroll multiplier multiplied by 1,000,000. Zero and negative multipliers are invalid.
- Sky positions are reduced rational objects: `{ "numerator": 1, "denominator": 3 }`.
- The visible sky interval is `[0, 1]`. A note is valid when `center ± width / 2` remains inside it.
- Beat-based duration entry is an editor view over integer microseconds. Beat counts are not persisted, and later BPM edits do not retime existing Hold or Field data.

## Manifest

`ProjectManifestV1` contains `schemaVersion`, a stable project UUID, metadata, creator-owned asset references, and one unique chart reference for every selected difficulty. A project must contain at least one chart and may contain at most one of each difficulty. Manifest timestamps use ISO 8601 strings.

## Chart

`ChartV1` contains:

- `difficulty`: `minimal`, `evolved`, `ultimate`, or `forbidden`;
- `level`: a free-form constant label which may be empty;
- `baseTiming`: fixed-point BPM, meter, and the chart time corresponding to beat zero;
- `events`: tempo, scroll-speed, and lane-visibility events;
- `notes`: the discriminated `tap`, `hold`, `flick`, and `field` union;
- optional `native`: unsupported SPC source lines and adapter version information.

Ground notes store `laneStart` plus `laneSpan`. Side lanes 0 and 5 have span 1. A Field is a group containing ordered segments; editor-authored chains stay time-contiguous, while each segment owns start/end centre and width plus independent easing modes, including independent geometry on both sides of a segment join. Imported time gaps remain loss-aware validation warnings rather than being silently rewritten.

## Evolution

Readers must inspect `schemaVersion` before accessing data. Unknown native text is not silently discarded, but its presence makes native export explicitly experimental.

During the current pre-release phase there is no persistent user dataset to migrate. Format changes rebuild fixtures and local recovery data directly unless migration is explicitly requested.
