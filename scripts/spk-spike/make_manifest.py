import argparse
import csv
import json
import math
from pathlib import Path

SPLITS = {"enroll", "dev", "test"}
MANIFEST_FIELDS = ["path", "split", "speaker", "role", "condition", "voiced_seconds"]


def build_manifest(
    data_root: Path,
    owner_id: str = "owner",
    media_ids: set[str] | None = None,
) -> list[dict]:
    root = data_root.resolve()
    if not root.is_dir():
        raise ValueError(f"data directory does not exist: {root}")
    media_ids = media_ids or {"media"}
    rows = []
    for wav_path in sorted(root.rglob("*.wav")):
        try:
            relative = wav_path.resolve().relative_to(root)
        except ValueError as exc:
            raise ValueError(f"recording escapes data directory: {wav_path}") from exc
        parts = relative.parts
        if len(parts) < 4:
            raise ValueError(
                f"recording must be under <split>/<speaker>/<condition>/: {relative}"
            )
        split, speaker, condition = parts[:3]
        if split not in SPLITS:
            raise ValueError(f"invalid split directory for {relative}: {split}")
        if not speaker or not condition:
            raise ValueError(f"speaker and condition directories are required: {relative}")
        sidecar = wav_path.with_suffix(".json")
        try:
            sidecar.resolve().relative_to(root)
            metadata = json.loads(sidecar.read_text(encoding="utf-8"))
        except (OSError, ValueError, json.JSONDecodeError) as exc:
            raise ValueError(f"unable to read recorder sidecar {sidecar}: {exc}") from exc
        if not isinstance(metadata, dict):
            raise ValueError(f"recorder sidecar must contain a JSON object: {sidecar}")
        voiced_ms = metadata.get("voicedMs")
        levels = metadata.get("levels")
        if voiced_ms is None and isinstance(levels, dict):
            voiced_ms = levels.get("voicedMs")
        try:
            voiced_seconds = float(voiced_ms) / 1000
        except (TypeError, ValueError) as exc:
            raise ValueError(f"recorder sidecar is missing numeric voicedMs: {sidecar}") from exc
        if not math.isfinite(voiced_seconds) or voiced_seconds < 0:
            raise ValueError(f"recorder sidecar has invalid voicedMs: {sidecar}")

        normalized_speaker = speaker.casefold()
        role = (
            "owner" if normalized_speaker == owner_id.casefold()
            else "media" if normalized_speaker in {item.casefold() for item in media_ids}
            else "other"
        )
        rows.append({
            "path": relative.as_posix(),
            "split": split,
            "speaker": speaker,
            "role": role,
            "condition": condition,
            "voiced_seconds": voiced_seconds,
        })
    if not rows:
        raise ValueError(f"no WAV recordings found under {root}")
    return rows


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Build a speaker-ID manifest from local WAV and recorder sidecar files."
    )
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--owner-id", default="owner")
    parser.add_argument("--media-id", action="append", dest="media_ids")
    args = parser.parse_args()
    try:
        rows = build_manifest(
            args.data,
            owner_id=args.owner_id,
            media_ids=set(args.media_ids or ["media"]),
        )
        output = args.output or args.data / "manifest.csv"
        output.parent.mkdir(parents=True, exist_ok=True)
        with output.open("w", newline="", encoding="utf-8") as stream:
            writer = csv.DictWriter(stream, fieldnames=MANIFEST_FIELDS)
            writer.writeheader()
            writer.writerows(rows)
    except (OSError, ValueError, csv.Error) as exc:
        parser.error(str(exc))
    print(f"Wrote {len(rows)} rows to {output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
