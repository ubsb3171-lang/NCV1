import unittest
from pathlib import Path
import sys

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))

from channel_mismatch import degrade_clip, summarize_condition


class ChannelMismatchTests(unittest.TestCase):
    def test_degrade_clip_applies_gain_and_opus_webm_roundtrip(self):
        sr = 16_000
        t = np.arange(sr * 2, dtype=np.float32) / sr
        clean = 0.2 * np.sin(2.0 * np.pi * 220.0 * t).astype(np.float32)

        louder = degrade_clip(clean, sample_rate=sr, gain_db=10.0, bitrate=128_000)
        quieter = degrade_clip(clean, sample_rate=sr, gain_db=-10.0, bitrate=128_000)

        self.assertEqual(louder.dtype, np.float32)
        self.assertEqual(len(louder), len(clean))
        self.assertGreater(float(np.sqrt(np.mean(louder**2))), float(np.sqrt(np.mean(clean**2))) * 2.0)
        self.assertLess(float(np.sqrt(np.mean(quieter**2))), float(np.sqrt(np.mean(clean**2))) * 0.5)
        self.assertLessEqual(float(np.max(np.abs(louder))), 1.0)

    def test_summarize_condition_computes_mean_p5_and_frr_at_1pct_far(self):
        genuine = [0.80, 0.70, 0.60, 0.50, 0.90]
        impostor = [0.10, 0.20, 0.30, 0.40, 0.55]
        summary = summarize_condition(genuine, impostor, threshold=0.55)
        self.assertAlmostEqual(summary["mean"], 0.70, places=6)
        self.assertAlmostEqual(summary["p5"], float(np.percentile(genuine, 5)), places=6)
        self.assertAlmostEqual(summary["frr"], 0.20, places=6)
        self.assertAlmostEqual(summary["far"], 0.20, places=6)


if __name__ == "__main__":
    unittest.main()
