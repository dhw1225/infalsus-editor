# Experimental SPC compatibility

SPC is an adapter format, never the editor's source of truth. The implementation in `src/core/spc.ts` is deliberately isolated and is tested only with synthetic text created for this repository.

## Mapping baseline

| Native command | V1 model | Status |
|---|---|---|
| `chart(bpm, meter, ...)` | base BPM and meter numerator | Partial; trailing native arguments are not named |
| `tap(timeMs, laneStart, laneSpan)` | `TapNote` | Supported |
| `hold(timeMs, laneStart, laneSpan, durationMs)` | `HoldNote` | Supported |
| `flick(timeMs, centreNum, denominator, widthNum, code)` | `FlickNote` | Codes 16=left and 4=right supported; other codes preserved with a warning |
| `skyarea(startMs, startCentreNum, startDen, startWidthNum, endCentreNum, endDen, endWidthNum, centreEase, widthEase, durationMs, group?)` | one `FieldSegment` | Supported with optional group preservation |
| `bpm(timeMs, bpm, meter, mode)` | `TempoEvent` | Supported; fourth-argument name remains provisional |
| `track(timeMs, multiplier)` | `ScrollSpeedEvent` | Supported for strictly positive multipliers; zero/negative values are rejected |
| `lane(timeMs, lane, enabled)` | `LaneVisibilityEvent` | Supported |
| `beam(...)` | none | Recognized in native grammar evidence but deliberately unsupported |

Unknown lines are retained under `chart.native.unknownLines` and appended during export with an explicit warning. This is loss-aware, not a promise that the game will accept the result.

## Compatibility policy

- Never add official charts as fixtures.
- Record the researched game build hashes before changing a native mapping.
- Preserve raw enum values whose names or semantics are uncertain.
- Do not expose Beam until a real parser/behaviour branch is locally confirmed.
