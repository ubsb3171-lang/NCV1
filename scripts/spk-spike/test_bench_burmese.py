import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from bench_burmese import build_condition_trials, make_split_plan
from fetch_slr80_subset import fetch_subset, select_subset


class BurmeseBenchmarkPlanTests(unittest.TestCase):
    def test_enrollment_and_test_files_are_disjoint_and_seeded(self):
        records = [
            {"path": Path(f"{speaker}-{index}.wav"), "speaker": speaker, "duration": duration}
            for speaker, durations in {
                "spk-a": [11.0, 10.0, 10.0, 3.0],
                "spk-b": [10.0, 11.0, 10.0, 3.0],
                "spk-c": [12.0, 9.0, 10.0, 3.0],
            }.items()
            for index, duration in enumerate(durations)
        ]

        plan = make_split_plan(records, enrollment_seconds=20.0, seed=1729)
        repeated = make_split_plan(records, enrollment_seconds=20.0, seed=1729)

        self.assertEqual(plan, repeated)
        for speaker, split in plan.items():
            self.assertGreaterEqual(
                sum(record["duration"] for record in split["enroll"]), 20.0
            )
            enroll_paths = {record["path"] for record in split["enroll"]}
            test_paths = {record["path"] for record in split["test"]}
            self.assertTrue(enroll_paths)
            self.assertTrue(test_paths)
            self.assertFalse(enroll_paths & test_paths)

    def test_trial_lists_use_every_other_speaker_as_impostor(self):
        plan = {
            "spk-a": {
                "enroll": [{"path": Path("a-enroll.wav"), "speaker": "spk-a", "duration": 20}],
                "test": [{"path": Path("a-test.wav"), "speaker": "spk-a", "duration": 5}],
            },
            "spk-b": {
                "enroll": [{"path": Path("b-enroll.wav"), "speaker": "spk-b", "duration": 20}],
                "test": [
                    {"path": Path("b-test-1.wav"), "speaker": "spk-b", "duration": 5},
                    {"path": Path("b-test-short.wav"), "speaker": "spk-b", "duration": 1.5},
                ],
            },
            "spk-c": {
                "enroll": [{"path": Path("c-enroll.wav"), "speaker": "spk-c", "duration": 20}],
                "test": [{"path": Path("c-test.wav"), "speaker": "spk-c", "duration": 5}],
            },
        }

        trials = build_condition_trials(plan)

        full = trials["full"]
        expected_same = {"spk-a": 1, "spk-b": 2, "spk-c": 1}
        expected_diff = {"spk-a": 3, "spk-b": 2, "spk-c": 3}
        for target in plan:
            target_trials = [trial for trial in full if trial["target"] == target]
            self.assertEqual(len(target_trials), 4)
            self.assertEqual(
                sum(trial["same_speaker"] for trial in target_trials), expected_same[target]
            )
            self.assertEqual(
                sum(not trial["same_speaker"] for trial in target_trials), expected_diff[target]
            )
        self.assertEqual(len(trials["first_2s"]), 9)
        self.assertEqual(len(trials["first_4s"]), 9)
        self.assertEqual(len(trials["noisy_4s"]), 9)
        self.assertTrue(
            all(
                trial["path"].name != "b-test-short.wav"
                for condition in ("first_2s", "first_4s", "noisy_4s")
                for trial in trials[condition]
            )
        )

    def test_split_rejects_speaker_without_enrollment_and_test_audio(self):
        records = [
            {"path": Path("only.wav"), "speaker": "solo", "duration": 21.0}
        ]
        with self.assertRaisesRegex(ValueError, "at least one test clip"):
            make_split_plan(records, enrollment_seconds=20.0, seed=1729)


class SubsetSelectionTests(unittest.TestCase):
    def test_selects_up_to_30_per_speaker_deterministically_and_takes_all_when_fewer(self):
        entries = []
        for idx in range(45):
            entries.append({"archive_member": f"wav/bur_1001_{idx:04d}.wav", "file_size": 100})
        for idx in range(12):
            entries.append({"archive_member": f"wav/bur_1002_{idx:04d}.wav", "file_size": 100})
        entries.append({"archive_member": "line_index_female.tsv", "file_size": 500})

        first = select_subset(entries, max_per_speaker=30, seed=1729)
        second = select_subset(entries, max_per_speaker=30, seed=1729)

        self.assertEqual(first, second)
        self.assertEqual(sum(1 for item in first if item["speaker"] == "1001"), 30)
        self.assertEqual(sum(1 for item in first if item["speaker"] == "1002"), 12)
        self.assertEqual(len(first), 42)

    def test_fetch_subset_skips_existing_and_retries_failures(self):
        class FakeRemoteZip:
            read_calls: dict[str, int] = {}

            def __init__(self, url: str, timeout: float = 30.0, session=None):
                self.url = url
                self.session = session

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def close(self):
                pass

            def infolist(self):
                from types import SimpleNamespace
                return [
                    SimpleNamespace(filename="bur_1111_a.wav", file_size=5, is_dir=lambda: False),
                    SimpleNamespace(filename="bur_1111_b.wav", file_size=5, is_dir=lambda: False),
                ]

            def read(self, member: str) -> bytes:
                FakeRemoteZip.read_calls[member] = FakeRemoteZip.read_calls.get(member, 0) + 1
                if member == "bur_1111_b.wav" and FakeRemoteZip.read_calls[member] == 1:
                    raise TimeoutError("transient")
                return b"WAV!!"

        FakeRemoteZip.read_calls.clear()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio_dir = root / "audio"
            audio_dir.mkdir()
            (audio_dir / "bur_1111_a.wav").write_bytes(b"WAV!!")
            manifest_path = root / "subset.json"

            with patch("fetch_slr80_subset._open_remote_zip", side_effect=FakeRemoteZip):
                with patch("fetch_slr80_subset.time.sleep", return_value=None):
                    manifest = fetch_subset(
                        audio_dir=audio_dir,
                        manifest_path=manifest_path,
                        max_per_speaker=30,
                        seed=1729,
                        retries=3,
                    )

            self.assertEqual(manifest["skipped_existing"], 1)
            self.assertEqual(manifest["extracted_this_run"], 1)
            self.assertEqual(FakeRemoteZip.read_calls.get("bur_1111_a.wav"), None)
            self.assertEqual(FakeRemoteZip.read_calls.get("bur_1111_b.wav"), 2)
            self.assertEqual((audio_dir / "bur_1111_b.wav").read_bytes(), b"WAV!!")

    def test_import_and_help_succeed_without_remotezip_or_requests(self):
        script_dir = Path(__file__).resolve().parent
        probe = (
            "import sys; "
            "sys.modules['remotezip'] = None; "
            "sys.modules['requests'] = None; "
            "import bench_burmese, fetch_slr80_subset; "
            "sys.argv = ['bench_burmese.py', '--help']; "
            "bench_burmese.main()"
        )
        proc = subprocess.run(
            [sys.executable, "-c", probe],
            cwd=str(script_dir),
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc.returncode, 0, msg=proc.stderr)
        self.assertIn("--model-id", proc.stdout)


if __name__ == "__main__":
    unittest.main()
