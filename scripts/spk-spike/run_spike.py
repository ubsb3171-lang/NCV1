import argparse
import json
import time
from pathlib import Path

import psutil


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--results", type=Path, required=True)
    parser.add_argument("--criteria", type=Path, default=Path(__file__).with_name("criteria.json"))
    args = parser.parse_args()
    args.results.mkdir(parents=True, exist_ok=True)
    criteria = json.loads(args.criteria.read_text(encoding="utf-8"))

    wavs = list(args.data.rglob("*.wav"))
    if not wavs:
        print("INCONCLUSIVE: no recordings found.")
        report = args.results / "report.md"
        report.write_text("# Speaker-ID Spike Report\n\nPENDING (needs owner recordings)\n", encoding="utf-8")
        return 2

    print("Recordings detected; run implementation requires a downloaded sherpa-onnx model.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
