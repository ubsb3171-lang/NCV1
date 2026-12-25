import json
import tempfile
import unittest
from pathlib import Path

from replay_flight_recorder import load_replay


class FlightRecorderReplayTests(unittest.TestCase):
    def test_reconstructs_ordered_phases_and_event_counts(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "call-test.json").write_text(
                json.dumps({"kind": "call", "timeline": [], "counters": {"turns": 1}}),
                encoding="utf-8",
            )
            (root / "events-test.jsonl").write_text(
                '{"t":0,"name":"call.start"}\n'
                '{"t":12,"name":"phase","from":"connecting","to":"listening"}\n'
                '{"t":18,"name":"phase","from":"listening","to":"thinking"}\n',
                encoding="utf-8",
            )

            replay = load_replay(root, "test")

            self.assertEqual(replay["summary"]["event_count"], 3)
            self.assertEqual(replay["summary"]["event_counts"]["phase"], 2)
            self.assertEqual(replay["summary"]["phase_transitions"][1]["to"], "thinking")

    def test_rejects_non_monotonic_event_times(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "call-test.json").write_text(
                json.dumps({"kind": "call", "timeline": [], "counters": {}}),
                encoding="utf-8",
            )
            (root / "events-test.jsonl").write_text(
                '{"t":20,"name":"phase"}\n{"t":19,"name":"phase"}\n',
                encoding="utf-8",
            )

            with self.assertRaisesRegex(ValueError, "moved backwards"):
                load_replay(root, "test")

    def test_rejects_path_like_stems(self):
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaisesRegex(ValueError, "stem"):
                load_replay(Path(directory), "../test")


if __name__ == "__main__":
    unittest.main()
