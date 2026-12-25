import argparse
import json
import math
import re
from collections import Counter
from pathlib import Path


def load_replay(recording_dir: Path, stem: str) -> dict:
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", stem):
        raise ValueError("stem must contain only ASCII letters, digits, hyphens, or underscores")
    call_path = recording_dir / f"call-{stem}.json"
    events_path = recording_dir / f"events-{stem}.jsonl"
    call = json.loads(call_path.read_text(encoding="utf-8"))
    if not isinstance(call, dict) or call.get("kind") != "call":
        raise ValueError(f"invalid call record: {call_path}")
    if not isinstance(call.get("timeline"), list) or not isinstance(call.get("counters"), dict):
        raise ValueError(f"call record is missing timeline or counters: {call_path}")

    events = []
    previous_time = -1.0
    for line_number, line in enumerate(events_path.read_text(encoding="utf-8").splitlines(), 1):
        try:
            event = json.loads(line)
        except json.JSONDecodeError as exc:
            raise ValueError(f"invalid event JSON at line {line_number}: {exc}") from exc
        if not isinstance(event, dict):
            raise ValueError(f"event at line {line_number} must be a JSON object")
        event_time = event.get("t")
        name = event.get("name")
        if (
            isinstance(event_time, bool)
            or not isinstance(event_time, (int, float))
            or not math.isfinite(event_time)
            or event_time < 0
        ):
            raise ValueError(f"event at line {line_number} has invalid monotonic time")
        if not isinstance(name, str) or not name:
            raise ValueError(f"event at line {line_number} is missing a name")
        if event_time < previous_time:
            raise ValueError(f"event time moved backwards at line {line_number}")
        previous_time = event_time
        events.append(event)

    phases = [
        {
            "t": event["t"],
            "from": event.get("from"),
            "to": event.get("to"),
            "reason": event.get("reason"),
        }
        for event in events
        if event["name"] == "phase"
    ]
    return {
        "call": call,
        "events": events,
        "summary": {
            "event_count": len(events),
            "last_event_ms": previous_time if events else None,
            "event_counts": dict(sorted(Counter(event["name"] for event in events).items())),
            "phase_transitions": phases,
        },
    }


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Reconstruct a local call timeline from dev-recorder JSON and JSONL files."
    )
    parser.add_argument("--recording-dir", type=Path, required=True)
    parser.add_argument("--stem", required=True)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    try:
        replay = load_replay(args.recording_dir, args.stem)
        result = json.dumps(replay, indent=2, ensure_ascii=False)
        if args.output:
            args.output.write_text(result + "\n", encoding="utf-8")
        else:
            print(result)
    except (OSError, ValueError, json.JSONDecodeError) as exc:
        parser.error(str(exc))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
