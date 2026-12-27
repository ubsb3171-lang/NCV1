import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from bench_burmese import (
    CONDITIONS,
    MODELS,
    NUM_THREADS,
    analyze_cross_clip_gap,
    analyze_speakers,
    build_condition_trials,
    make_split_plan,
    _write_markdown_report,
    verify_model_sha256,
)
from fetch_slr80_subset import fetch_subset, select_subset


class BurmeseBenchmarkPlanTests(unittest.TestCase):
    def test_model_sha256_mismatch_stops_before_loading(self):
        with tempfile.TemporaryDirectory() as tmp:
            model_path = Path(tmp) / "model.onnx"
            model_path.write_bytes(b"wrong model")
            with self.assertRaisesRegex(ValueError, "model SHA-256 mismatch"):
                verify_model_sha256(model_path, "A")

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
        self.assertIn("first_1s", CONDITIONS)
        self.assertEqual(len(trials["first_1s"]), 12)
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

    def test_cross_clip_gap_and_speaker_error_concentration(self):
        plan = {
            "0366": {
                "enroll": [{"path": Path("bur_0366_0000000100.wav"), "speaker": "0366", "duration": 10.0}],
                "test": [
                    {"path": Path("bur_0366_0000000200.wav"), "speaker": "0366", "duration": 5.0},
                    {"path": Path("bur_0366_0000000900.wav"), "speaker": "0366", "duration": 5.0},
                ],
            },
            "0644": {
                "enroll": [{"path": Path("bur_0644_0000000100.wav"), "speaker": "0644", "duration": 10.0}],
                "test": [
                    {"path": Path("bur_0644_0000000300.wav"), "speaker": "0644", "duration": 5.0},
                    {"path": Path("bur_0644_0000000700.wav"), "speaker": "0644", "duration": 5.0},
                ],
            },
        }
        scores = {
            ("0366", Path("bur_0366_0000000200.wav")): 0.90,
            ("0366", Path("bur_0366_0000000900.wav")): 0.80,
            ("0644", Path("bur_0644_0000000300.wav")): 0.40,
            ("0644", Path("bur_0644_0000000700.wav")): 0.50,
            ("0366", Path("bur_0644_0000000300.wav")): 0.10,
            ("0366", Path("bur_0644_0000000700.wav")): 0.10,
            ("0644", Path("bur_0366_0000000200.wav")): 0.10,
            ("0644", Path("bur_0366_0000000900.wav")): 0.10,
        }
        gap = analyze_cross_clip_gap(plan, scores)
        self.assertFalse(gap["has_session_metadata"])
        self.assertIn("same session", gap["limitation"])
        self.assertEqual(gap["trial_count"], 4)

        trials = build_condition_trials(plan)["full"]
        spk_summary = analyze_speakers(trials, scores, threshold_eer=0.60, threshold_far_1=0.60)
        self.assertEqual(spk_summary["worst_speakers"][0]["speaker"], "0644")
        self.assertEqual(spk_summary["worst_speakers"][0]["fn_at_far_1"], 2)
        self.assertEqual(spk_summary["total_fn_at_far_1"], 2)
        self.assertAlmostEqual(spk_summary["top3_fn_share_at_far_1"], 1.0)

    def test_models_include_b_and_d_and_report_revision_preserves_first_run(self):
        self.assertEqual(
            MODELS["B"], "3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx"
        )
        self.assertEqual(MODELS["D"], "wespeaker_en_voxceleb_CAM++.onnx")
        self.assertEqual(NUM_THREADS, 1)

        with tempfile.TemporaryDirectory() as tmp:
            results_dir = Path(tmp)
            original_report = results_dir / "burmese_benchmark_report.md"
            original_report.write_text("# First Run Report\n", encoding="utf-8")
            original_json = results_dir / "model-A.json"
            original_json.write_text('{"first_run": true}\n', encoding="utf-8")

            sample_payload = {
                "model_id": "B",
                "model_file": MODELS["B"],
                "model_bytes": 123,
                "model_sha256": "53cab20b" + "0" * 56,
                "model_load_seconds": 0.5,
                "num_threads": 1,
                "rss_before_mb": 50.0,
                "rss_after_load_mb": 100.0,
                "rss_increase_mb": 50.0,
                "rss_after_runs_mb": 120.0,
                "speaker_count": 2,
                "dataset_audio_files": 4,
                "latency_2_to_4_seconds": {
                    "count": 4,
                    "num_threads": 1,
                    "includes_fbank_in_total": True,
                    "feature_p50_ms": 5.0,
                    "feature_p95_ms": 8.0,
                    "model_p50_ms": 40.0,
                    "model_p95_ms": 60.0,
                    "total_p50_ms": 45.0,
                    "total_p95_ms": 68.0,
                    "p50_ms": 45.0,
                    "p95_ms": 68.0,
                },
                "cross_clip_gap": {
                    "has_session_metadata": False,
                    "limitation": "enrolment and test come from the same session; real use will be harder.",
                    "trial_count": 2,
                    "mean_genuine_cosine": 0.85,
                    "order_gap_pearson_r": 0.01,
                    "hash_gap_pearson_r": -0.02,
                    "near_order_half_mean_cosine": 0.85,
                    "far_order_half_mean_cosine": 0.85,
                    "near_hash_half_mean_cosine": 0.85,
                    "far_hash_half_mean_cosine": 0.85,
                },
                "condition_metrics": {
                    "full": {
                        "speakers": 2,
                        "genuine_trials": 2,
                        "impostor_trials": 2,
                        "eer": 0.05,
                        "frr_far_1": 0.1,
                        "frr_far_2": 0.05,
                        "bootstrap": {
                            "eer_95_ci": [0.01, 0.09],
                            "frr_far_1_95_ci": [0.02, 0.18],
                            "frr_far_2_95_ci": [0.01, 0.10],
                            "speaker_resamples": 1000,
                        },
                        "speaker_analysis": {
                            "total_fn_at_eer": 1,
                            "total_fn_at_far_1": 1,
                            "top3_fn_share_at_eer": 1.0,
                            "top3_fn_share_at_far_1": 1.0,
                            "worst_speakers": [
                                {
                                    "speaker": "0644",
                                    "genuine_trials": 1,
                                    "mean_genuine": 0.42,
                                    "min_genuine": 0.42,
                                    "p10_genuine": 0.42,
                                    "fn_at_eer": 1,
                                    "fn_at_far_1": 1,
                                    "frr_at_far_1": 1.0,
                                }
                            ],
                            "worst_by_mean_genuine": [
                                {
                                    "speaker": "0644",
                                    "genuine_trials": 1,
                                    "mean_genuine": 0.42,
                                    "min_genuine": 0.42,
                                    "p10_genuine": 0.42,
                                    "fn_at_eer": 1,
                                    "fn_at_far_1": 1,
                                    "frr_at_far_1": 1.0,
                                }
                            ],
                        },
                    }
                },
            }
            (results_dir / "model-B-r2.json").write_text(
                json.dumps(sample_payload), encoding="utf-8"
            )
            revision_path = _write_markdown_report(results_dir, revision="r2")

            self.assertEqual(revision_path.name, "burmese_benchmark_report_r2.md")
            self.assertEqual(original_report.read_text(encoding="utf-8"), "# First Run Report\n")
            self.assertEqual(original_json.read_text(encoding="utf-8"), '{"first_run": true}\n')
            report_text = revision_path.read_text(encoding="utf-8")
            self.assertIn("95% CI", report_text)
            self.assertIn("num_threads=1", report_text)
            self.assertIn("fbank", report_text)
            self.assertIn("same session", report_text)
            self.assertIn("0644", report_text)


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
