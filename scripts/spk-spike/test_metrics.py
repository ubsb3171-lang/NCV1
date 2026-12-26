import csv
import json
import math
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import numpy as np

from run_spike import (
    bootstrap_eer_ci,
    bootstrap_frr_ci,
    eer_scores,
    evaluate_model,
    frr_at_far,
    guard_dev_test_split,
    load_manifest,
    underpowered,
    apply_criteria,
    build_recorder_trials,
)


CRITERIA = {
    "owner_frr_overall_max": 0.10,
    "owner_frr_mixed_max": 0.15,
    "owner_min_voiced_seconds": 1.5,
    "far_speaker_far_max": 0.02,
    "media_far_max": 0.05,
    "p95_embedding_latency_ms_max": 150,
    "rss_delta_mb_max": 120,
    "uncertainty_delta": 0.05,
    "bootstrap_resamples": 50,
}


class MetricsTests(unittest.TestCase):
    def setUp(self):
        self.rng = np.random.default_rng(20261224)

    def embeddings(self, center, count, spread=0.04):
        result = []
        for _ in range(count):
            value = np.asarray(center, dtype=np.float64) + self.rng.normal(0, spread, 192)
            value /= np.linalg.norm(value)
            result.append(value)
        return result

    def test_eer_and_frr_at_far(self):
        owner = np.ones(192)
        other = -np.ones(192)
        owner_embeddings = self.embeddings(owner, 200, 0.02)
        other_embeddings = self.embeddings(other, 200, 0.08)
        genuine = [float(np.dot(owner_embeddings[i], owner_embeddings[(i + 1) % 200])) for i in range(200)]
        impostor = [float(np.dot(owner_embeddings[i], other_embeddings[i])) for i in range(200)]
        eer, threshold = eer_scores(genuine, impostor)
        frr, observed_far = frr_at_far(genuine, impostor, 0.01)
        self.assertGreaterEqual(threshold, -1)
        self.assertGreaterEqual(eer, 0)
        self.assertLessEqual(eer, 1)
        self.assertGreaterEqual(frr, 0)
        self.assertLessEqual(observed_far, 0.01)

    def test_bootstrap_intervals_resample_frr_and_eer_metrics(self):
        frr_low, frr_high = bootstrap_frr_ci([0.8] * 40, 0.9, 100, 123)
        eer_low, eer_high = bootstrap_eer_ci([0.9] * 40, [0.1] * 40, 100, 123)
        self.assertEqual((frr_low, frr_high), (1.0, 1.0))
        self.assertEqual((eer_low, eer_high), (0.0, 0.0))

    def test_underpowered_and_inconclusive(self):
        self.assertTrue(underpowered(39, 40))
        self.assertFalse(underpowered(40, 40))
        verdict, reasons = apply_criteria(0.05, 0.10, 0.01, 0.02, 100, 80, CRITERIA,
                                          inconclusive=True, reasons=["owner test underpowered"])
        self.assertEqual(verdict, "INCONCLUSIVE")
        self.assertTrue(reasons)

    def test_dev_test_leakage_guard(self):
        path = Path("/tmp/shared.wav")
        with self.assertRaises(ValueError):
            guard_dev_test_split([path], [path])

    def test_manifest_requires_split_metadata_and_keeps_paths_inside_data_root(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "inside.wav").touch()
            manifest = root / "manifest.csv"
            with manifest.open("w", newline="", encoding="utf-8") as stream:
                writer = csv.DictWriter(stream, fieldnames=[
                    "path", "split", "speaker", "condition", "voiced_seconds",
                ])
                writer.writeheader()
                writer.writerow({
                    "path": "inside.wav", "split": "dev", "speaker": "owner",
                    "condition": "burmese", "voiced_seconds": "2.0",
                })
            rows = load_manifest(manifest, root)
            self.assertEqual(rows[0]["split"], "dev")
            self.assertEqual(rows[0]["voiced_seconds"], 2.0)

            with manifest.open("w", newline="", encoding="utf-8") as stream:
                writer = csv.DictWriter(stream, fieldnames=[
                    "path", "split", "speaker", "condition", "voiced_seconds",
                ])
                writer.writeheader()
                writer.writerow({
                    "path": "../outside.wav", "split": "test", "speaker": "owner",
                    "condition": "burmese", "voiced_seconds": "2.0",
                })
            with self.assertRaises(ValueError):
                load_manifest(manifest, root)

    def test_recorder_builder_excludes_enrollment_and_dropped_routes(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            owner_times = [
                ("2026-12-26T10:00:00Z", 12000),
                ("2026-12-26T10:00:01Z", 8000),
                ("2026-12-26T10:00:02Z", 2000),
                ("2026-12-26T10:00:03Z", 2000),
            ]
            for index, (timestamp, voiced_ms) in enumerate(owner_times):
                wav = root / f"utt-owner-{index}.wav"
                wav.touch()
                wav.with_suffix(".json").write_text(json.dumps({
                    "tag": "Owner",
                    "route": "processed",
                    "voicedMs": voiced_ms,
                    "timestamp": timestamp,
                    "language": "burmese",
                    "ttsOverlap": False,
                }), encoding="utf-8")
            dropped = root / "utt-dropped.wav"
            dropped.touch()
            dropped.with_suffix(".json").write_text(json.dumps({
                "tag": "Owner",
                "route": "echo_suppressed",
                "voicedMs": 5000,
                "timestamp": "2026-12-26T10:00:04Z",
            }), encoding="utf-8")
            other = root / "utt-other.wav"
            other.touch()
            other.with_suffix(".json").write_text(json.dumps({
                "tag": "Other person",
                "route": "processed",
                "voicedMs": 2000,
                "timestamp": "2026-12-26T10:00:05Z",
            }), encoding="utf-8")

            trials = build_recorder_trials(root, enroll_seconds=20)
            enroll = [trial for trial in trials if trial["split"] == "enroll"]
            test_owner = [
                trial for trial in trials
                if trial["split"] == "test" and trial["role"] == "owner"
            ]

            self.assertEqual(len(enroll), 2)
            self.assertTrue(all(trial["path"].name.startswith("utt-owner-") for trial in enroll))
            self.assertFalse(any(trial["path"].name == "utt-dropped.wav" for trial in trials))
            self.assertFalse(any(trial["path"].name == "utt-owner-0.wav" for trial in trials if trial["split"] == "test"))
            self.assertIn("utt-other.wav", {trial["path"].name for trial in trials})
            self.assertEqual(test_owner[0]["condition"], "burmese")

    def test_verdict_is_capped_inconclusive_without_both_impostor_kinds(self):
        root = Path("/virtual/data")
        trials = [
            {"path": root / "e.wav", "split": "enroll", "speaker": "owner", "role": "owner",
             "condition": "mixed", "voiced_seconds": 2.0},
            {"path": root / "g.wav", "split": "test", "speaker": "owner", "role": "owner",
             "condition": "mixed", "voiced_seconds": 2.0},
            {"path": root / "h.wav", "split": "dev", "speaker": "household", "role": "other",
             "condition": "mixed", "voiced_seconds": 2.0},
        ]
        embeddings = [np.asarray([1.0, 0.0]), np.asarray([0.9, 0.1]), np.asarray([0.0, 1.0])]
        embeddings = [value / np.linalg.norm(value) for value in embeddings]
        stats = {"durations_s": [2.0] * 3, "latencies_ms": [50.0] * 3,
                 "rss_delta_mb": 10.0}
        trials.insert(1, {"path": root / "d.wav", "split": "dev", "speaker": "owner",
                          "role": "owner", "condition": "mixed", "voiced_seconds": 2.0})
        embeddings.insert(1, np.asarray([1.0, 0.0], dtype=np.float64))
        stats["durations_s"].insert(1, 2.0)
        stats["latencies_ms"].insert(1, 50.0)

        result = evaluate_model(Path("candidate.onnx"), trials, embeddings, stats, CRITERIA)
        self.assertEqual(result["verdict"], "INCONCLUSIVE")

    def test_manifest_accepts_arbitrary_speaker_ids_and_optional_roles(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "inside.wav").touch()
            manifest = root / "manifest.csv"
            with manifest.open("w", newline="", encoding="utf-8") as stream:
                writer = csv.DictWriter(stream, fieldnames=[
                    "path", "split", "speaker", "role", "condition", "voiced_seconds",
                ])
                writer.writeheader()
                writer.writerow({
                    "path": "inside.wav", "split": "enroll", "speaker": "alice-01",
                    "role": "owner", "condition": "mixed", "voiced_seconds": "2.0",
                })
            rows = load_manifest(manifest, root)
            self.assertEqual(rows[0]["speaker"], "alice-01")
            self.assertEqual(rows[0]["role"], "owner")

    def test_threshold_comes_from_dev_voiced_trials_and_metrics_use_test_only(self):
        root = Path("/virtual/data")
        records = [
            ("enroll", "owner", "mixed", 2.0, [1.0, 0.0]),
            ("dev", "owner", "mixed", 2.0, [0.9, math.sqrt(0.19)]),
            ("dev", "other1", "mixed", 2.0, [0.0, 1.0]),
            ("test", "owner", "mixed", 2.0, [0.8, 0.6]),
            ("test", "owner", "short", 0.5, [1.0, 0.0]),
            ("test", "other1", "mixed", 2.0, [0.7, math.sqrt(0.51)]),
            ("test", "other2", "english", 2.0, [0.0, 1.0]),
            ("test", "media", "tv", 2.0, [0.0, 1.0]),
        ]
        records.extend(
            ("test", "media", "tv", 2.0, [0.0, 1.0]) for _ in range(29)
        )
        trials = [{
            "path": root / f"{index}.wav",
            "split": split,
            "speaker": speaker,
            "condition": condition,
            "voiced_seconds": duration,
        } for index, (split, speaker, condition, duration, _) in enumerate(records)]
        vectors = [np.asarray(vector, dtype=np.float64) for *_, vector in records]
        stats = {
            "durations_s": [1.0] + [3.0] * (len(records) - 1),
            "latencies_ms": [500.0] + [50.0] * (len(records) - 1),
            "rss_delta_mb": 10.0,
        }

        result = evaluate_model(Path("candidate.onnx"), trials, vectors, stats, CRITERIA)

        self.assertAlmostEqual(result["threshold"], 0.9)
        self.assertEqual(result["owner_frr"], 1.0)
        self.assertEqual(result["short_owner_frr"], 0.0)
        self.assertEqual(result["trial_counts"]["owner_test_eligible"], 1)
        self.assertEqual(result["latency_p95_2_4_ms"], 50.0)
        self.assertEqual(result["condition_metrics"]["mixed"]["owner_count"], 1)
        self.assertTrue(result["underpowered"]["owner_mixed"])
        self.assertEqual(result["trial_counts"]["media"], 30)
        self.assertFalse(result["underpowered"]["media"])

    def test_nova_is_report_only_and_other_speakers_can_have_arbitrary_ids(self):
        root = Path("/virtual/data")
        records = [
            ("enroll", "alice", "owner", "mixed", 2.0, [1.0, 0.0]),
            ("dev", "alice", "owner", "mixed", 2.0, [0.9, math.sqrt(0.19)]),
            ("dev", "tv-guest", "other", "tv", 2.0, [0.0, 1.0]),
            ("test", "alice", "owner", "mixed", 2.0, [0.9, math.sqrt(0.19)]),
            ("test", "alice", "owner", "nova", 2.0, [0.0, 1.0]),
            ("test", "tv-guest", "other", "tv", 2.0, [0.0, 1.0]),
            ("test", "living-room-tv", "media", "tv", 2.0, [0.0, 1.0]),
        ]
        trials = [{
            "path": root / f"{index}.wav",
            "split": split,
            "speaker": speaker,
            "role": role,
            "condition": condition,
            "voiced_seconds": duration,
        } for index, (split, speaker, role, condition, duration, _) in enumerate(records)]
        vectors = [np.asarray(vector, dtype=np.float64) for *_, vector in records]
        stats = {
            "durations_s": [3.0] * len(records),
            "latencies_ms": [50.0] * len(records),
            "rss_delta_mb": 10.0,
        }

        result = evaluate_model(Path("candidate.onnx"), trials, vectors, stats, CRITERIA)

        self.assertEqual(result["owner_frr"], 0.0)
        self.assertTrue(result["condition_metrics"]["nova"]["report_only"])
        self.assertEqual(result["condition_metrics"]["nova"]["owner_frr"], 1.0)
        self.assertEqual(result["speaker_metrics"]["tv-guest"]["count"], 1)
        self.assertEqual(result["speaker_metrics"]["living-room-tv"]["role"], "media")

    def test_missing_test_cells_serialize_as_null_metrics(self):
        root = Path("/virtual/data")
        records = [
            ("enroll", "owner", [1.0, 0.0]),
            ("dev", "owner", [0.9, math.sqrt(0.19)]),
            ("dev", "other1", [0.0, 1.0]),
        ]
        trials = [{
            "path": root / f"{index}.wav",
            "split": split,
            "speaker": speaker,
            "condition": "mixed",
            "voiced_seconds": 2.0,
        } for index, (split, speaker, _) in enumerate(records)]
        vectors = [np.asarray(vector) for _, _, vector in records]
        stats = {"durations_s": [3.0] * 3, "latencies_ms": [50.0] * 3, "rss_delta_mb": 10.0}

        result = evaluate_model(Path("candidate.onnx"), trials, vectors, stats, CRITERIA)

        self.assertEqual(result["verdict"], "INCONCLUSIVE")
        self.assertIsNone(result["owner_frr"])
        self.assertIsNone(result["test_eer"])
        json.dumps(result, allow_nan=False)

    def test_main_reports_load_failures_as_inconclusive_and_nonzero(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            data = root / "data"
            data.mkdir()
            rows = [
                ("enroll", "owner", "mixed"),
                ("dev", "owner", "mixed"),
                ("dev", "other1", "mixed"),
                ("test", "owner", "mixed"),
            ]
            manifest = data / "manifest.csv"
            with manifest.open("w", newline="", encoding="utf-8") as stream:
                writer = csv.DictWriter(stream, fieldnames=[
                    "path", "split", "speaker", "condition", "voiced_seconds",
                ])
                writer.writeheader()
                for index, (split, speaker, condition) in enumerate(rows):
                    relative = f"{split}-{index}.wav"
                    (data / relative).touch()
                    writer.writerow({
                        "path": relative, "split": split, "speaker": speaker,
                        "condition": condition, "voiced_seconds": "2.0",
                    })
            criteria = root / "criteria.json"
            criteria.write_text(json.dumps(CRITERIA), encoding="utf-8")
            model = root / "fake.onnx"
            original_glob = Path.glob

            def fake_glob(path, pattern):
                if path.name == "models" and pattern == "*.onnx":
                    return iter([model])
                return original_glob(path, pattern)

            args = [
                "run_spike.py", "--data", str(data), "--results", str(root / "results"),
                "--criteria", str(criteria),
            ]
            with mock.patch.object(sys, "argv", args), \
                    mock.patch.object(Path, "glob", fake_glob), \
                    mock.patch("run_spike.load_embeddings", side_effect=RuntimeError("model load failed")):
                from run_spike import main
                exit_code = main()

            report = (root / "results" / "report.md").read_text(encoding="utf-8")
            model_report = json.loads((root / "results" / "fake.json").read_text(encoding="utf-8"))
            self.assertEqual(exit_code, 2)
            self.assertIn("Overall status: **INCONCLUSIVE**", report)
            self.assertNotIn("PENDING", report)
            self.assertEqual(model_report["verdict"], "INCONCLUSIVE")

    def test_main_writes_dev_selected_and_2_4_second_metrics(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            data = root / "data"
            data.mkdir()
            rows = [
                ("enroll", "owner", "mixed", 2.0),
                ("dev", "owner", "mixed", 2.0),
                ("dev", "other1", "mixed", 2.0),
                ("test", "owner", "mixed", 2.0),
                ("test", "owner", "short", 0.5),
                ("test", "other1", "mixed", 2.0),
                ("test", "other2", "english", 2.0),
                ("test", "media", "tv", 2.0),
            ]
            manifest = data / "manifest.csv"
            with manifest.open("w", newline="", encoding="utf-8") as stream:
                writer = csv.DictWriter(stream, fieldnames=[
                    "path", "split", "speaker", "condition", "voiced_seconds",
                ])
                writer.writeheader()
                for index, (split, speaker, condition, voiced_seconds) in enumerate(rows):
                    relative = f"{split}-{index}.wav"
                    (data / relative).touch()
                    writer.writerow({
                        "path": relative, "split": split, "speaker": speaker,
                        "condition": condition, "voiced_seconds": voiced_seconds,
                    })
            criteria = root / "criteria.json"
            criteria.write_text(json.dumps(CRITERIA), encoding="utf-8")
            model = root / "candidate.onnx"
            vectors = [
                np.asarray([1.0, 0.0]),
                np.asarray([0.9, math.sqrt(0.19)]),
                np.asarray([0.0, 1.0]),
                np.asarray([0.8, 0.6]),
                np.asarray([1.0, 0.0]),
                np.asarray([0.7, math.sqrt(0.51)]),
                np.asarray([0.0, 1.0]),
                np.asarray([0.0, 1.0]),
            ]
            stats = {
                "durations_s": [1.0] + [3.0] * 7,
                "latencies_ms": [500.0] + [50.0] * 7,
                "rss_delta_mb": 10.0,
            }
            original_glob = Path.glob

            def fake_glob(path, pattern):
                if path.name == "models" and pattern == "*.onnx":
                    return iter([model])
                return original_glob(path, pattern)

            args = [
                "run_spike.py", "--data", str(data), "--results", str(root / "results"),
                "--criteria", str(criteria),
            ]
            with mock.patch.object(sys, "argv", args), \
                    mock.patch.object(Path, "glob", fake_glob), \
                    mock.patch("run_spike.load_embeddings", return_value=(vectors, stats)):
                from run_spike import main
                exit_code = main()

            report = (root / "results" / "report.md").read_text(encoding="utf-8")
            result = json.loads((root / "results" / "candidate.json").read_text(encoding="utf-8"))
            self.assertEqual(exit_code, 2)
            self.assertIn("INCONCLUSIVE", report)
            self.assertAlmostEqual(result["threshold"], 0.9)
            self.assertEqual(result["latency_p95_2_4_ms"], 50.0)
            self.assertEqual(result["owner_frr"], 1.0)
            self.assertEqual(result["short_owner_frr"], 0.0)

    def test_module_import_does_not_require_recorder_runtime_packages(self):
        script = (
            "import sys; sys.modules['psutil'] = None; sys.modules['soundfile'] = None; "
            "import run_spike"
        )
        subprocess.run(
            [sys.executable, "-c", script],
            cwd=Path(__file__).parent,
            env=os.environ.copy(),
            check=True,
            capture_output=True,
            text=True,
        )


if __name__ == "__main__":
    unittest.main()
