#!/usr/bin/env python3

import argparse
import json
import math
from datetime import datetime
from pathlib import Path


def _timestamp(metadata: dict, wav: Path) -> tuple[float, str]:
    raw = metadata.get("timestamp")
    if isinstance(raw, str):
        try:
            parsed = datetime.fromisoformat(raw.replace("Z", "+00:00"))
            return parsed.timestamp(), raw
        except ValueError:
            pass
    return wav.stat().st_mtime, str(raw or "")


def build_silero_manifest(recording_dir: Path) -> list[dict]:
    root = recording_dir.resolve()
    if not root.is_dir():
        raise ValueError(f"recording directory does not exist: {root}")

    rows = []
    for wav in root.rglob("utt-*.wav"):
        sidecar = wav.with_suffix(".json")
        if not sidecar.is_file():
            continue
        try:
            metadata = json.loads(sidecar.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        if not isinstance(metadata, dict):
            continue
        if str(metadata.get("route") or "").strip().casefold() != "processed":
            continue
        if str(metadata.get("tag") or "").strip().casefold() != "owner":
            continue
        try:
            voiced_ms = float(metadata.get("voicedMs"))
        except (TypeError, ValueError):
            continue
        if not math.isfinite(voiced_ms) or voiced_ms < 1500:
            continue
        time_key, timestamp = _timestamp(metadata, wav)
        rows.append({
            "path": wav.resolve().relative_to(root).as_posix(),
            "source": "owner-recorder",
            "timestamp": timestamp,
            "tag": "Owner",
            "route": "processed",
            "voicedMs": voiced_ms,
            "language": str(metadata.get("language") or "unknown"),
            "ttsOverlap": bool(metadata.get("ttsOverlap")),
            "distance": metadata.get("distance"),
            "tv": metadata.get("tv"),
            "_time": time_key,
        })
    rows.sort(key=lambda row: (row["_time"], row["path"]))
    for row in rows:
        row.pop("_time", None)
    return rows


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Build a processed-owner manifest for Silero replay."
    )
    parser.add_argument("--recording-dir", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    try:
        rows = build_silero_manifest(args.recording_dir)
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(
            json.dumps({"rows": rows}, indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
    print(f"Wrote {len(rows)} rows to {args.output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
