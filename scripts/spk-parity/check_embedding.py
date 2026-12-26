#!/usr/bin/env python3
"""Compare the Rust embedder with ONNX Runtime on shared synthetic features."""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import kaldi_native_fbank
import numpy as np
import onnxruntime as ort


ROOT = Path(__file__).resolve().parents[2]
TARGET = ROOT / "src-tauri" / "target"
SAMPLE_RATE = 16_000


def synthetic_speech() -> np.ndarray:
    time_axis = np.arange(2 * SAMPLE_RATE, dtype=np.float32) / SAMPLE_RATE
    envelope = np.maximum(0.0, np.sin(2.0 * np.pi * 3.2 * time_axis)) ** 1.5
    samples = np.zeros_like(time_axis)
    for harmonic in range(1, 13):
        samples += (
            0.22
            * envelope
            / harmonic
            * np.sin(2.0 * np.pi * 123.0 * harmonic * time_axis)
        )
    return samples.astype(np.float32)


def reference_features(samples: np.ndarray, model: ort.InferenceSession) -> np.ndarray:
    metadata = model.get_modelmeta().custom_metadata_map
    for key in ("sample_rate", "normalize_samples", "feature_normalize_type", "output_dim"):
        if key not in metadata:
            raise ValueError(f"model metadata is missing {key}")
    sample_rate = int(metadata["sample_rate"])
    if sample_rate != SAMPLE_RATE:
        raise ValueError(f"expected model sample rate {SAMPLE_RATE}, got {sample_rate}")

    options = kaldi_native_fbank.FbankOptions()
    options.frame_opts.samp_freq = sample_rate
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
    waveform = samples if metadata["normalize_samples"].lower() in ("1", "true") else samples * 32768.0
    extractor = kaldi_native_fbank.OnlineFbank(options)
    extractor.accept_waveform(sample_rate, waveform.tolist())
    extractor.input_finished()
    features = np.stack(
        [extractor.get_frame(index) for index in range(extractor.num_frames_ready)]
    ).astype(np.float32)
    if metadata["feature_normalize_type"] == "global-mean":
        features -= features.mean(axis=0, keepdims=True)
    elif metadata["feature_normalize_type"]:
        raise ValueError(f"unsupported feature normalization {metadata['feature_normalize_type']}")
    return features


def build_rust_binary() -> Path:
    environment = os.environ.copy()
    environment["CARGO_TARGET_DIR"] = str(TARGET)
    print(
        "Building Rust embed_dump: cargo build --release --features dev-models "
        "--manifest-path src-tauri/crates/moe-spk/Cargo.toml --bin embed_dump",
        flush=True,
    )
    subprocess.run(
        [
            "cargo",
            "build",
            "--release",
            "--features",
            "dev-models",
            "--manifest-path",
            str(ROOT / "src-tauri" / "crates" / "moe-spk" / "Cargo.toml"),
            "--bin",
            "embed_dump",
        ],
        cwd=ROOT,
        env=environment,
        check=True,
    )
    return TARGET / "release" / "embed_dump.exe"


def cosine(left: np.ndarray, right: np.ndarray) -> float:
    denominator = np.linalg.norm(left) * np.linalg.norm(right)
    if denominator == 0:
        return 0.0
    return float(np.dot(left, right) / denominator)


def main() -> int:
    model_path = os.environ.get("MOE_SPK_MODEL")
    if not model_path:
        print("SKIPPED: model not found")
        return 0
    path = Path(model_path)
    if not path.is_file():
        print(f"embedding parity failed: model not found: {path}", file=sys.stderr)
        return 1
    try:
        session = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])
        features = reference_features(synthetic_speech(), session)
        expected = session.run(None, {session.get_inputs()[0].name: features[None, :, :]})[0]
        expected = np.asarray(expected, dtype=np.float32).reshape(-1)
        expected_norm = np.linalg.norm(expected)
        if expected_norm == 0 or not np.isfinite(expected_norm):
            raise ValueError("Python ONNX Runtime returned an invalid embedding")
        expected /= expected_norm

        executable = build_rust_binary()
        samples = synthetic_speech()
        result = subprocess.run(
            [str(executable), str(path)],
            input=json.dumps({"samples": samples.tolist()}),
            text=True,
            capture_output=True,
            cwd=ROOT,
            check=True,
        )
        actual = np.asarray(json.loads(result.stdout)["embedding"], dtype=np.float32)
        if actual.shape != expected.shape:
            raise AssertionError(f"embedding shape mismatch: {actual.shape} != {expected.shape}")
        similarity = cosine(actual, expected)
        print(f"embedding cosine={similarity:.9f} dimension={actual.size}")
        if similarity < 0.99:
            raise AssertionError(f"embedding cosine {similarity:.9f} is below 0.99")
        return 0
    except Exception as error:  # noqa: BLE001 - command boundary prints all failures
        print(f"embedding parity failed: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
