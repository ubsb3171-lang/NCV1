import json
import tempfile
import unittest
from pathlib import Path

from make_silero_manifest import build_silero_manifest


class SileroManifestTests(unittest.TestCase):
    def test_owner_recorder_rows_are_ordered_and_processed_only(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            rows = [
                ("utt-later.wav", "2026-12-26T10:00:02Z", "Owner", "processed", 2500),
                ("utt-earlier.wav", "2026-12-26T10:00:01Z", "Owner", "processed", 1800),
                ("utt-dropped.wav", "2026-12-26T10:00:03Z", "Owner", "echo_suppressed", 3000),
                ("utt-other.wav", "2026-12-26T10:00:04Z", "Other person", "processed", 2200),
            ]
            for name, timestamp, tag, route, voiced_ms in rows:
                wav = root / name
                wav.touch()
                wav.with_suffix(".json").write_text(
                    json.dumps({
                        "timestamp": timestamp,
                        "tag": tag,
                        "route": route,
                        "voicedMs": voiced_ms,
                        "language": "burmese",
                        "ttsOverlap": False,
                    }),
                    encoding="utf-8",
                )

            manifest = build_silero_manifest(root)

            self.assertEqual(
                [row["path"] for row in manifest],
                ["utt-earlier.wav", "utt-later.wav"],
            )
            self.assertTrue(all(row["source"] == "owner-recorder" for row in manifest))
            self.assertTrue(all(row["route"] == "processed" for row in manifest))
            self.assertEqual(manifest[0]["voicedMs"], 1800)

    def test_missing_sidecar_and_invalid_route_are_skipped(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "utt-missing.wav").touch()
            (root / "utt-invalid.wav").touch()
            (root / "utt-invalid.json").write_text(
                json.dumps({"tag": "Owner", "route": "processed", "voicedMs": "bad"}),
                encoding="utf-8",
            )

            self.assertEqual(build_silero_manifest(root), [])


if __name__ == "__main__":
    unittest.main()
