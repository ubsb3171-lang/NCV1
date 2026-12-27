#!/usr/bin/env python3
"""Compare synthetic Kaldi fbank references with the Rust implementation."""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import kaldi_native_fbank
import numpy as np


ROOT = Path(__file__).resolve().parents[2]
MODEL_A_SHA = "e6af4d4c444f3dab01d991bb9b7d5af98eb979e329f6c8880a19d5553561ed25"
SAMPLE_RATE = 16_000


def make_signals() -> list[dict[str, object]]:
    duration = 2.0
    time_axis = np.arange(int(SAMPLE_RATE * duration), dtype=np.float32) / SAMPLE_RATE
    chirp = 0.18 * np.sin(
        2.0 * np.pi * (110.0 * time_axis + 620.0 * time_axis**2 / (2.0 * duration))
    )
    speech = np.zeros_like(time_axis)
    syllable_envelope = np.maximum(0.0, np.sin(2.0 * np.pi * 3.2 * time_axis)) ** 1.5
    for harmonic in range(1, 13):
        speech += (
            0.22
            * syllable_envelope
            / harmonic
            * np.sin(2.0 * np.pi * (123.0 * harmonic) * time_axis)
        )
    rng = np.random.default_rng(20261226)
    harmonic_noise = np.zeros_like(time_axis)
    for harmonic in range(1, 9):
        harmonic_noise += (
            0.2
            / harmonic
            * np.sin(2.0 * np.pi * 137.0 * harmonic * time_axis)
        )
    harmonic_noise += rng.normal(0.0, 0.015, size=time_axis.shape).astype(np.float32)
    return [
        {"name": "chirp", "samples": chirp.astype(np.float32)},
        {"name": "harmonic-tone-plus-noise", "samples": harmonic_noise.astype(np.float32)},
        {"name": "synthetic-speech", "samples": speech.astype(np.float32)},
    ]


def reference_fbank(samples: np.ndarray) -> np.ndarray:
    options = kaldi_native_fbank.FbankOptions()
    options.frame_opts.samp_freq = SAMPLE_RATE
    options.frame_opts.frame_length_ms = 25.0
    options.frame_opts.frame_shift_ms = 10.0
    options.frame_opts.dither = 0.0
    options.frame_opts.snip_edges = False
    options.frame_opts.remove_dc_offset = True
    options.frame_opts.preemph_coeff = 0.97
    options.frame_opts.window_type = "povey"
    options.frame_opts.round_to_power_of_two = True
    options.mel_opts.low_freq = 20.0
    options.mel_opts.high_freq = -400.0
    options.mel_opts.num_bins = 80
    extractor = kaldi_native_fbank.OnlineFbank(options)
    extractor.accept_waveform(SAMPLE_RATE, samples.tolist())
    extractor.input_finished()
    frames = np.stack(
        [extractor.get_frame(index) for index in range(extractor.num_frames_ready)]
    ).astype(np.float32)
    frames -= frames.mean(axis=0, keepdims=True)
    return frames


def cosine(left: np.ndarray, right: np.ndarray) -> float:
    denominator = np.linalg.norm(left) * np.linalg.norm(right)
    if denominator == 0:
        return 0.0
    return float(np.dot(left, right) / denominator)


def build_rust() -> Path:
    command = [
        "cargo",
        "build",
        "--release",
        "--features",
        "dev-models",
        "--manifest-path",
        str(ROOT / "src-tauri" / "crates" / "moe-spk" / "Cargo.toml"),
        "--bin",
        "fbank_dump",
    ]
    environment = os.environ.copy()
    target_directory = ROOT / "src-tauri" / "target"
    environment["CARGO_TARGET_DIR"] = str(target_directory)
    subprocess.run(command, cwd=ROOT, check=True, env=environment)
    executable = target_directory / "release" / "fbank_dump.exe"
    if not executable.is_file():
        raise FileNotFoundError(f"Rust fbank binary not found: {executable}")
    return executable


def main() -> int:
    try:
        signals = make_signals()
        refs = [reference_fbank(signal["samples"]) for signal in signals]
        payload = {
            "model_sha256": MODEL_A_SHA,
            "sample_rate": SAMPLE_RATE,
            "signals": [
                {"name": signal["name"], "samples": signal["samples"].tolist()}
                for signal in signals
            ],
        }
        rust_executable = build_rust()
        result = subprocess.run(
            [str(rust_executable)],
            input=json.dumps(payload),
            text=True,
            capture_output=True,
            cwd=ROOT,
            check=True,
        )
        actual = json.loads(result.stdout)["signals"]
        report: list[dict[str, object]] = []
        for expected, got in zip(refs, actual, strict=True):
            vector = np.asarray(got["data"], dtype=np.float32).reshape(
                got["frames"], got["bins"]
            )
            if vector.shape != expected.shape:
                raise AssertionError(
                    f"{got['name']}: shape mismatch {vector.shape} != {expected.shape}"
                )
            maximum_difference = float(np.max(np.abs(vector - expected)))
            similarity = cosine(vector.ravel(), expected.ravel())
            print(
                f"{got['name']}: frames={vector.shape[0]} bins={vector.shape[1]} "
                f"cosine={similarity:.9f} max_abs_difference={maximum_difference:.9g}"
            )
            if similarity < 0.999:
                raise AssertionError(f"{got['name']}: cosine below 0.999")
            report.append(
                {
                    "name": got["name"],
                    "frames": vector.shape[0],
                    "bins": vector.shape[1],
                    "cosine": similarity,
                    "max_abs_difference": maximum_difference,
                }
            )
        print("synthetic-only generator: scripts/spk-parity/gen_ref.py")
        return 0
    except Exception as error:  # noqa: BLE001 - command boundary prints all failures
        print(f"fbank parity failed: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
