import unittest
from pathlib import Path

import numpy as np

from run_spike import (
    bootstrap_ci,
    eer_scores,
    frr_at_far,
    guard_dev_test_split,
    underpowered,
    apply_criteria,
)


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

    def test_bootstrap_ci(self):
        low, high = bootstrap_ci([0.8, 0.82, 0.79, 0.81] * 20, 1000, 123)
        self.assertLess(low, high)
        self.assertGreaterEqual(low, 0.79)
        self.assertLessEqual(high, 0.81)

    def test_underpowered_and_inconclusive(self):
        self.assertTrue(underpowered(39, 40))
        self.assertFalse(underpowered(40, 40))
        criteria = {
            "owner_frr_overall_max": 0.10,
            "owner_frr_mixed_max": 0.15,
            "far_speaker_far_max": 0.02,
            "media_far_max": 0.05,
            "p95_embedding_latency_ms_max": 150,
            "rss_delta_mb_max": 120,
        }
        verdict, reasons = apply_criteria(0.05, 0.10, 0.01, 0.02, 100, 80, criteria,
                                          inconclusive=True, reasons=["owner test underpowered (39 trials)"])
        self.assertEqual(verdict, "INCONCLUSIVE")
        self.assertTrue(reasons)

    def test_dev_test_leakage_guard(self):
        path = Path("/tmp/shared.wav")
        with self.assertRaises(ValueError):
            guard_dev_test_split([path], [path])


if __name__ == "__main__":
    unittest.main()
