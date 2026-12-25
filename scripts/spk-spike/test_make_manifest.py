import json
import tempfile
import unittest
from pathlib import Path

from make_manifest import build_manifest


class MakeManifestTests(unittest.TestCase):
    def test_builds_role_labeled_rows_from_folder_layout_and_recorder_sidecars(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            recordings = [
                ("enroll", "alice", "burmese", "owner.wav", 2400),
                ("dev", "bob", "mixed", "other.wav", 1900),
                ("test", "living-room-tv", "tv", "media.wav", 3000),
            ]
            for split, speaker, condition, name, voiced_ms in recordings:
                wav = root / split / speaker / condition / name
                wav.parent.mkdir(parents=True, exist_ok=True)
                wav.touch()
                wav.with_suffix(".json").write_text(
                    json.dumps({"voicedMs": voiced_ms}),
                    encoding="utf-8",
                )

            rows = build_manifest(root, owner_id="alice", media_ids={"living-room-tv"})

            self.assertEqual(
                {
                    row["speaker"]: (row["role"], row["voiced_seconds"])
                    for row in rows
                },
                {
                    "alice": ("owner", 2.4),
                    "bob": ("other", 1.9),
                    "living-room-tv": ("media", 3.0),
                },
            )
            self.assertTrue(all(Path(root / row["path"]).is_file() for row in rows))

    def test_requires_voiced_duration_in_sidecar(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            wav = root / "test" / "alice" / "mixed" / "clip.wav"
            wav.parent.mkdir(parents=True)
            wav.touch()
            wav.with_suffix(".json").write_text("{}", encoding="utf-8")

            with self.assertRaisesRegex(ValueError, "voicedMs"):
                build_manifest(root, owner_id="alice", media_ids=set())


if __name__ == "__main__":
    unittest.main()
