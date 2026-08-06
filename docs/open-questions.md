# Open questions

These unknowns do not block visual authoring, but must be resolved before native compatibility or play simulation is described as exact.

| Question | Current handling | Evidence needed |
|---|---|---|
| Meanings of Flick native values 2 and 8 | Preserve `nativeCode`, infer a display direction, emit warning | Local call-site/state evidence or developer documentation |
| Exact name/semantics of BPM command argument 4 | Store provisional `phaseMode` reset/continue | Synthetic native playback across a BPM boundary |
| Field safety recovery at rare cross-group boundaries | Groups remain explicit; editor previews confirmed per-segment samples | Frame-by-frame local state trace using a synthetic chart |
| Native format changes after 2026-05-30 | Adapter tagged `experimental-v1`; research hashes are normative | Re-hash and re-check a newer local build read-only |
| Exact internal interpolation at `track()` boundaries | Editor uses independently implemented piecewise integration and accepts positive multipliers only | Synthetic local playback measurements across several positive speed changes |
| High-polling-rate mouse delivery in WebView2 | Deferred to milestone 2 | Pointer event gap measurements; Raw Input only if repeated gaps exceed 8 ms |

Official Addressables and custom `sam` containers are intentionally not unpacked. The editor does not require them.
