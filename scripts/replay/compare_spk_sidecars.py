#!/usr/bin/env python3
"""Compare development-recorder sidecar tags with speaker shadow predictions."""

import argparse
import json
from collections import defaultdict
from pathlib import Path


def load_sidecars(recording_dir: Path) -> list[dict]:
    sidecars = []
    for path in sorted(recording_dir.rglob("utt-*.json")):
        try:
            value = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as error:
            raise ValueError(f"could not read sidecar {path}: {error}") from error
        if not isinstance(value, dict):
            raise ValueError(f"sidecar must be a JSON object: {path}")
        if not isinstance(value.get("utteranceId"), str):
            raise ValueError(f"sidecar is missing utteranceId: {path}")
        sidecars.append(value)
    return sidecars


def true_speaker(sidecar: dict, truth: dict[str, str] | None) -> str:
    utterance_id = sidecar["utteranceId"]
    if truth is not None:
        value = truth.get(utterance_id)
        if not isinstance(value, str) or not value:
            return "unknown"
        return value
    tag = sidecar.get("tag")
    if tag == "Owner":
        return "owner"
    if tag == "Other person":
        return "other"
    return "unknown"


def ratio(numerator: int, denominator: int) -> float:
    return numerator / denominator if denominator else 0.0


def analyze(sidecars: list[dict], truth: dict[str, str] | None = None) -> dict:
    owner_total = 0
    owner_recognized = 0
    non_owner_total = 0
    false_owner = 0
    by_speaker: dict[str, list[dict]] = defaultdict(list)

    for sidecar in sidecars:
        speaker = true_speaker(sidecar, truth)
        predicted = sidecar.get("speakerLabel")
        if speaker == "owner":
            owner_total += 1
            owner_recognized += predicted == "Owner"
        elif speaker != "unknown":
            non_owner_total += 1
            false_owner += predicted == "Owner"
            by_speaker[speaker].append(sidecar)

    stable_speakers = 0
    for utterances in by_speaker.values():
        utterances.sort(key=lambda item: str(item.get("timestamp", "")))
        stable_id = None
        for item in utterances[:3]:
            if item.get("speakerLabel") == "Other" and isinstance(item.get("speakerId"), str):
                stable_id = item["speakerId"]
                break
        if stable_id is None:
            continue
        if all(
            item.get("speakerLabel") != "Other"
            or item.get("speakerId") == stable_id
            for item in utterances
        ):
            stable_speakers += 1

    return {
        "owner_recognition": ratio(owner_recognized, owner_total),
        "false_owner": ratio(false_owner, non_owner_total),
        "label_stability": ratio(stable_speakers, len(by_speaker)),
        "counts": {
            "owner_total": owner_total,
            "owner_recognized": owner_recognized,
            "non_owner_total": non_owner_total,
            "false_owner": false_owner,
            "other_speaker_groups": len(by_speaker),
            "stable_speaker_groups": stable_speakers,
        },
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--recording-dir", type=Path, required=True)
    parser.add_argument("--truth-json", type=Path)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()

    truth = None
    if args.truth_json:
        value = json.loads(args.truth_json.read_text(encoding="utf-8"))
        if not isinstance(value, dict):
            raise ValueError("truth JSON must be an object mapping utteranceId to owner/other")
        truth = value
    report = analyze(load_sidecars(args.recording_dir), truth)
    serialized = json.dumps(report, indent=2) + "\n"
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(serialized, encoding="utf-8")
    else:
        print(serialized, end="")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
