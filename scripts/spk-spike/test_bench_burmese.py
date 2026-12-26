import unittest
from pathlib import Path

from bench_burmese import build_condition_trials, make_split_plan


class BurmeseBenchmarkPlanTests(unittest.TestCase):
    def test_enrollment_and_test_files_are_disjoint_and_seeded(self):
        records = [
            {"path": Path(f"{speaker}-{index}.wav"), "speaker": speaker, "duration": duration}
            for speaker, durations in {
                "spk-a": [11.0, 10.0, 3.0],
                "spk-b": [10.0, 11.0, 3.0],
                "spk-c": [12.0, 9.0, 3.0],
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
        for target in plan:
            target_trials = [trial for trial in full if trial["target"] == target]
            self.assertEqual(len(target_trials), 3)
            self.assertEqual(
                sum(trial["same_speaker"] for trial in target_trials), 1
            )
            self.assertEqual(
                sum(not trial["same_speaker"] for trial in target_trials), 2
            )
        self.assertEqual(len(trials["first_2s"]), 6)
        self.assertEqual(len(trials["first_4s"]), 6)
        self.assertEqual(len(trials["noisy_4s"]), 6)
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


if __name__ == "__main__":
    unittest.main()
