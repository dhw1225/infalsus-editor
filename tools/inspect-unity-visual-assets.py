"""Read-only inventory/export helper for visual reference research.

The game input is never modified. Exported PNG files are written only to the
explicit output directory and must not be committed to this repository.
"""

from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

from UnityPy.environment import Environment


VISUAL_TYPES = {"Material", "Mesh", "Shader", "Sprite", "Texture2D"}
DEFAULT_PATTERN = (
    r"tap|hold|flick|sky|lane|track|floor|judge|note|glow|edge|grid|wall|"
    r"cursor|line|backing|burst|area"
)


def safe_name(value: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9_.-]+", "_", value).strip("._")
    return cleaned[:120] or "unnamed"


def scan_bundle(bundle: Path, matcher: re.Pattern[str]) -> list[dict[str, object]]:
    environment = Environment(str(bundle))
    records: list[dict[str, object]] = []
    for obj in environment.objects:
        type_name = obj.type.name
        if type_name not in VISUAL_TYPES:
            continue
        try:
            name = obj.peek_name() or ""
        except Exception:
            name = ""
        if not matcher.search(name):
            continue
        record: dict[str, object] = {
            "bundle": str(bundle),
            "pathId": obj.path_id,
            "type": type_name,
            "name": name,
        }
        if type_name == "Texture2D":
            try:
                texture = obj.parse_as_object()
                record.update(
                    width=texture.m_Width,
                    height=texture.m_Height,
                    format=str(texture.m_TextureFormat),
                )
            except Exception as error:
                record["parseError"] = str(error)
        records.append(record)
    return records


def export_textures(records: list[dict[str, object]], output: Path) -> list[str]:
    output.mkdir(parents=True, exist_ok=True)
    exported: list[str] = []
    by_bundle: dict[str, set[int]] = {}
    for record in records:
        if record["type"] in {"Texture2D", "Sprite"}:
            by_bundle.setdefault(str(record["bundle"]), set()).add(int(record["pathId"]))

    for bundle_path, path_ids in by_bundle.items():
        environment = Environment(bundle_path)
        bundle_key = Path(bundle_path).stem[:12]
        for obj in environment.objects:
            if obj.path_id not in path_ids:
                continue
            try:
                data = obj.parse_as_object()
                destination = output / (
                    f"{bundle_key}-{obj.path_id}-{safe_name(data.m_Name)}.png"
                )
                data.image.save(destination)
                exported.append(str(destination))
            except Exception as error:
                exported.append(f"ERROR {bundle_path}:{obj.path_id}: {error}")
    return exported


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--pattern", default=DEFAULT_PATTERN)
    parser.add_argument("--export", action="store_true")
    args = parser.parse_args()

    matcher = re.compile(args.pattern, re.IGNORECASE)
    bundles = sorted(args.source.glob("*.bundle"))
    records: list[dict[str, object]] = []
    errors: list[dict[str, str]] = []
    for index, bundle in enumerate(bundles, start=1):
        try:
            records.extend(scan_bundle(bundle, matcher))
        except Exception as error:
            errors.append({"bundle": str(bundle), "error": str(error)})
        if index % 50 == 0:
            print(f"scanned {index}/{len(bundles)} bundles; matches={len(records)}")

    args.output.mkdir(parents=True, exist_ok=True)
    inventory_path = args.output / "visual-assets.json"
    inventory_path.write_text(
        json.dumps({"records": records, "errors": errors}, indent=2),
        encoding="utf-8",
    )
    summary_path = args.output / "visual-assets.txt"
    summary_path.write_text(
        "\n".join(
            f"{record['type']}\t{record['name']}\t"
            f"{Path(str(record['bundle'])).name}\t{record['pathId']}\t"
            f"{record.get('width', '')}x{record.get('height', '')}"
            for record in sorted(
                records,
                key=lambda record: (
                    str(record["type"]),
                    str(record["name"]).casefold(),
                    str(record["bundle"]),
                ),
            )
        ),
        encoding="utf-8",
    )
    print(f"wrote {len(records)} matches and {len(errors)} errors to {inventory_path}")
    if args.export:
        exported = export_textures(records, args.output / "textures")
        (args.output / "exports.json").write_text(
            json.dumps(exported, indent=2), encoding="utf-8"
        )
        print(f"processed {len(exported)} matching Texture2D/Sprite objects")


if __name__ == "__main__":
    main()
