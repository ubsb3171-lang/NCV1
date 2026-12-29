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


def percentile(values: list[int], p: int) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    rank = max(0, (len(ordered) * p + 99) // 100 - 1)
    return float(ordered[min(rank, len(ordered) - 1)])


def unknown_reason(sidecar: dict) -> str:
    reason = sidecar.get("unknownReason")
    if isinstance(reason, str) and reason:
        return reason
    return "unknown"


def reliable_unknown(sidecar: dict) -> bool:
    return "speakerReliable" not in sidecar


def verdict(owner_accept: float, other_to_owner: float, latency_p95: float,
            owner_count: int, other_count: int) -> str:
    if owner_count < 100 or other_count < 40:
        return "INCONCLUSIVE"
    if owner_accept >= 0.90 and other_to_owner <= 0.02 and latency_p95 <= 150:
        return "GO for advice"
    return "NO-GO"


def analyze(sidecars: list[dict], truth: dict[str, str] | None = None) -> dict:
    owner_total = 0
    owner_recognized = 0
    non_owner_total = 0
    false_owner = 0
    by_speaker: dict[str, list[dict]] = defaultdict(list)
    reliable_owner_total = 0
    reliable_owner_accepted = 0
    reliable_other_total = 0
    reliable_other_to_owner = 0
    unknown_counts = defaultdict(int)
    latencies: list[int] = []
    unreliable_during_nova = {
        "count": 0,
        "owner_total": 0,
        "non_owner_total": 0,
        "false_owner": 0,
        "labels": defaultdict(int),
    }
    reliable_unknown_count = 0

    for sidecar in sidecars:
        speaker = true_speaker(sidecar, truth)
        predicted = sidecar.get("speakerLabel")
        reliable = sidecar.get("speakerReliable")
        if reliable is False:
            unreliable_during_nova["count"] += 1
            unreliable_during_nova["labels"][str(predicted)] += 1
            if speaker == "owner":
                unreliable_during_nova["owner_total"] += 1
            elif speaker != "unknown":
                unreliable_during_nova["non_owner_total"] += 1
                unreliable_during_nova["false_owner"] += predicted == "Owner"
            continue
        if reliable_unknown(sidecar):
            reliable_unknown_count += 1
            continue

        if isinstance(sidecar.get("speakerLatencyMs"), (int, float)):
            latencies.append(max(0, round(float(sidecar["speakerLatencyMs"]))))

        if predicted == "Unknown":
            unknown_counts[unknown_reason(sidecar)] += 1

        voiced_ms = sidecar.get("voicedMs")
        if isinstance(voiced_ms, (int, float)) and voiced_ms >= 4000:
            if speaker == "owner":
                reliable_owner_total += 1
                reliable_owner_accepted += predicted == "Owner"
            elif speaker != "unknown":
                reliable_other_total += 1
                reliable_other_to_owner += predicted == "Owner"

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

    latency_p50 = percentile(latencies, 50)
    latency_p95 = percentile(latencies, 95)
    owner_accept = ratio(reliable_owner_accepted, reliable_owner_total)
    other_to_owner = ratio(reliable_other_to_owner, reliable_other_total)
    verdict_line = verdict(
        owner_accept,
        other_to_owner,
        latency_p95,
        reliable_owner_total,
        reliable_other_total,
    )

    return {
        "owner_recognition": ratio(owner_recognized, owner_total),
        "false_owner": ratio(false_owner, non_owner_total),
        "label_stability": ratio(stable_speakers, len(by_speaker)),
        "owner_accept_long": owner_accept,
        "other_to_owner": other_to_owner,
        "unknown_rate_per_reason": {
            reason: ratio(count, reliable_owner_total + reliable_other_total)
            for reason, count in sorted(unknown_counts.items())
        },
        "speaker_latency_ms": {"p50": latency_p50, "p95": latency_p95},
        "proposals": {
            "owner_accept_min": 0.90,
            "other_to_owner_max": 0.02,
        },
        "verdict": verdict_line,
        "reliable_unknown_rows": reliable_unknown_count,
        "unreliable_during_nova_speech": {
            **unreliable_during_nova,
            "labels": dict(unreliable_during_nova["labels"]),
        },
        "counts": {
            "owner_total": owner_total,
            "owner_recognized": owner_recognized,
            "non_owner_total": non_owner_total,
            "false_owner": false_owner,
            "other_speaker_groups": len(by_speaker),
            "stable_speaker_groups": stable_speakers,
            "owner_long_total": reliable_owner_total,
            "owner_long_accepted": reliable_owner_accepted,
            "other_long_total": reliable_other_total,
            "other_to_owner": reliable_other_to_owner,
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
    print(
        f"Verdict: {report['verdict']}; "
        "owner accept proposal >=90%, other-to-owner proposal <=2% "
        "(proposal values for the owner to confirm).",
        file=__import__("sys").stderr,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
