#!/usr/bin/env python3
"""Offline R1 channel-mismatch experiment on SLR80 clips.

Simulates WebView MediaRecorder degradation (Opus in WebM via PyAV libopus at
48 kHz mono, 128 kbps default, plus +-10 dB gain change to imitate AGC) and
measures clean/clean, degraded/clean, and clean/degraded same-speaker scores.
"""

from __future__ import annotations

import argparse
import io
import json
from collections import defaultdict
from pathlib import Path
from typing import Iterable

import av
import numpy as np
import scipy.signal
import soundfile as sf


TARGET_SR = 16_000
OPUS_SR = 48_000
DEFAULT_OPUS_BITRATE = 128_000
DEFAULT_SEED = 1729
ENROLL_CLIPS = 5
MAX_4S_SAMPLES = TARGET_SR * 4


def degrade_clip(
    samples: np.ndarray,
    sample_rate: int = TARGET_SR,
    gain_db: float = 0.0,
    bitrate: int = DEFAULT_OPUS_BITRATE,
) -> np.ndarray:
    """Apply gain (clipped to [-1, 1]) and round-trip through Opus in WebM."""
    arr = np.asarray(samples, dtype=np.float32)
    if arr.size == 0:
        return np.zeros(0, dtype=np.float32)
    gain = float(10.0 ** (gain_db / 20.0))
    gained = np.clip(arr * gain, -1.0, 1.0).astype(np.float32)

    buf = io.BytesIO()
    with av.open(buf, mode="w", format="webm") as out_container:
        stream = out_container.add_stream("libopus", rate=OPUS_SR)
        stream.layout = "mono"
        stream.bit_rate = bitrate
        resampler = av.audio.resampler.AudioResampler(
            format="s16", layout="mono", rate=OPUS_SR
        )
        in_frame = av.AudioFrame.from_ndarray(
            gained[np.newaxis, :], format="flt", layout="mono"
        )
        in_frame.sample_rate = sample_rate
        for rf in resampler.resample(in_frame):
            for pkt in stream.encode(rf):
                out_container.mux(pkt)
        for rf in resampler.resample(None):
            for pkt in stream.encode(rf):
                out_container.mux(pkt)
        for pkt in stream.encode(None):
            out_container.mux(pkt)

    buf.seek(0)
    chunks: list[np.ndarray] = []
    with av.open(buf, mode="r", format="webm") as in_container:
        dec_resampler = av.audio.resampler.AudioResampler(
            format="flt", layout="mono", rate=sample_rate
        )
        for frame in in_container.decode(audio=0):
            for rf in dec_resampler.resample(frame):
                chunks.append(rf.to_ndarray()[0])
        for rf in dec_resampler.resample(None):
            chunks.append(rf.to_ndarray()[0])

    decoded = np.concatenate(chunks) if chunks else np.zeros(0, dtype=np.float32)
    if len(decoded) >= len(arr):
        return decoded[: len(arr)].astype(np.float32)
    return np.pad(decoded, (0, len(arr) - len(decoded))).astype(np.float32)


def threshold_for_far(impostor: Iterable[float], far_target: float = 0.01) -> float:
    scores = np.sort(np.asarray(list(impostor), dtype=np.float64))
    if scores.size == 0:
        raise ValueError("impostor scores must not be empty")
    for threshold in scores:
        if float(np.mean(scores >= threshold)) <= far_target:
            return float(threshold)
    return float(scores[-1] + 1e-6)


def summarize_condition(
    genuine: Iterable[float], impostor: Iterable[float], threshold: float
) -> dict[str, float | int]:
    gen = np.asarray(list(genuine), dtype=np.float64)
    imp = np.asarray(list(impostor), dtype=np.float64)
    return {
        "genuine_count": int(gen.size),
        "impostor_count": int(imp.size),
        "threshold": float(threshold),
        "mean": float(np.mean(gen)),
        "p5": float(np.percentile(gen, 5)),
        "p50": float(np.percentile(gen, 50)),
        "p95": float(np.percentile(gen, 95)),
        "frr": float(np.mean(gen < threshold)),
        "far": float(np.mean(imp >= threshold)),
    }


def _xorshift_shuffle(items: list, seed: int) -> None:
    state = max(1, seed) & 0xFFFFFFFFFFFFFFFF
    for index in range(len(items) - 1, 0, -1):
        state ^= (state << 13) & 0xFFFFFFFFFFFFFFFF
        state ^= (state >> 7) & 0xFFFFFFFFFFFFFFFF
        state ^= (state << 17) & 0xFFFFFFFFFFFFFFFF
        other = state % (index + 1)
        items[index], items[other] = items[other], items[index]


def _speaker_seed(speaker: str) -> int:
    h = 0
    for byte in speaker.encode("utf-8"):
        h = (((h << 5) | (h >> 59)) ^ byte) & 0xFFFFFFFFFFFFFFFF
    return DEFAULT_SEED ^ h


def _cosine(a: np.ndarray, b: np.ndarray) -> float:
    return float(np.dot(a, b) / (np.linalg.norm(a) * np.linalg.norm(b)))


def _normalized_mean(embeddings: list[np.ndarray]) -> np.ndarray:
    mean = np.mean(np.stack(embeddings, axis=0), axis=0)
    return mean / np.linalg.norm(mean)


def _score_pairings(
    enroll_embs: dict[str, list[np.ndarray]],
    test_embs: dict[str, list[np.ndarray]],
) -> tuple[list[float], list[float]]:
    speakers = sorted(enroll_embs.keys())
    centroids = {spk: _normalized_mean(enroll_embs[spk]) for spk in speakers}
    genuine: list[float] = []
    impostor: list[float] = []
    for spk in speakers:
        c = centroids[spk]
        for emb in test_embs[spk]:
            genuine.append(_cosine(c, emb))
        for other in speakers:
            if other == spk:
                continue
            for emb in test_embs[other]:
                impostor.append(_cosine(c, emb))
    return genuine, impostor


def run_experiment(
    audio_dir: Path,
    model_path: Path,
    bitrate: int = DEFAULT_OPUS_BITRATE,
    clip_mode: str = "4s_capped",
) -> dict:
    import sherpa_onnx

    by_speaker: dict[str, list[Path]] = defaultdict(list)
    for path in sorted(audio_dir.glob("bur_*.wav")):
        parts = path.name.split("_")
        if len(parts) >= 3:
            by_speaker[parts[1]].append(path)

    cfg = sherpa_onnx.SpeakerEmbeddingExtractorConfig(
        model=str(model_path), num_threads=1
    )
    extractor = sherpa_onnx.SpeakerEmbeddingExtractor(cfg)

    def embed(samples: np.ndarray) -> np.ndarray:
        stream = extractor.create_stream()
        stream.accept_waveform(TARGET_SR, samples.astype(np.float32))
        stream.input_finished()
        vec = np.asarray(extractor.compute(stream), dtype=np.float64)
        return vec / np.linalg.norm(vec)

    variants = ["clean", "degraded_pm10db", "opus_0db", "opus_plus10db", "opus_minus10db"]
    enroll_embs: dict[str, dict[str, list[np.ndarray]]] = {v: {} for v in variants}
    test_embs: dict[str, dict[str, list[np.ndarray]]] = {v: {} for v in variants}

    clip_idx = 0
    for speaker, paths in sorted(by_speaker.items()):
        paths = list(paths)
        _xorshift_shuffle(paths, _speaker_seed(speaker))
        for v in variants:
            enroll_embs[v][speaker] = []
            test_embs[v][speaker] = []

        for idx, wav_path in enumerate(paths):
            raw, sr = sf.read(wav_path, dtype="float32")
            if raw.ndim > 1:
                raw = np.mean(raw, axis=1)
            if sr != TARGET_SR:
                pcm = scipy.signal.resample_poly(raw, TARGET_SR, sr).astype(np.float32)
            else:
                pcm = raw.astype(np.float32)
            if clip_mode == "4s_capped":
                pcm = pcm[:MAX_4S_SAMPLES]

            alt_gain = 10.0 if (clip_idx % 2 == 0) else -10.0
            clip_idx += 1

            audio_variants = {
                "clean": pcm,
                "degraded_pm10db": degrade_clip(pcm, TARGET_SR, alt_gain, bitrate),
                "opus_0db": degrade_clip(pcm, TARGET_SR, 0.0, bitrate),
                "opus_plus10db": degrade_clip(pcm, TARGET_SR, 10.0, bitrate),
                "opus_minus10db": degrade_clip(pcm, TARGET_SR, -10.0, bitrate),
            }
            target = enroll_embs if idx < ENROLL_CLIPS else test_embs
            for v, samples in audio_variants.items():
                target[v][speaker].append(embed(samples))

    clean_g, clean_i = _score_pairings(enroll_embs["clean"], test_embs["clean"])
    t_1pct = threshold_for_far(clean_i, 0.01)

    results = {
        "codec": "libopus in webm (PyAV; standalone ffmpeg CLI unavailable)",
        "opus_sample_rate_hz": OPUS_SR,
        "opus_bitrate_bps": bitrate,
        "clip_mode": clip_mode,
        "speaker_count": len(by_speaker),
        "clean_1pct_far_threshold": t_1pct,
        "conditions": {},
    }

    pairings = [
        ("clean/clean", "clean", "clean"),
        ("degraded/clean", "degraded_pm10db", "clean"),
        ("clean/degraded", "clean", "degraded_pm10db"),
        ("opus_0db/clean", "opus_0db", "clean"),
        ("clean/opus_0db", "clean", "opus_0db"),
        ("opus_+10db/clean", "opus_plus10db", "clean"),
        ("clean/opus_+10db", "clean", "opus_plus10db"),
        ("opus_-10db/clean", "opus_minus10db", "clean"),
        ("clean/opus_-10db", "clean", "opus_minus10db"),
    ]
    for label, enr_key, tst_key in pairings:
        g, i = _score_pairings(enroll_embs[enr_key], test_embs[tst_key])
        results["conditions"][label] = summarize_condition(g, i, t_1pct)

    return results


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--audio-dir", type=Path, required=True)
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--bitrate", type=int, default=DEFAULT_OPUS_BITRATE)
    parser.add_argument("--clip-mode", choices=["4s_capped", "full"], default="4s_capped")
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()

    results = run_experiment(
        args.audio_dir, args.model, bitrate=args.bitrate, clip_mode=args.clip_mode
    )
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8")

    print(
        f"Codec: {results['codec']} @ {results['opus_bitrate_bps']} bps, "
        f"mode={results['clip_mode']}, clean 1% FAR threshold={results['clean_1pct_far_threshold']:.5f}"
    )
    print(f"{'Condition':<20} {'Mean':>8} {'p5':>8} {'FRR@1%FAR':>10} {'ObsFAR':>8}")
    for name, stats in results["conditions"].items():
        print(
            f"{name:<20} {stats['mean']:8.4f} {stats['p5']:8.4f} "
            f"{stats['frr']:10.4%} {stats['far']:8.4%}"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
