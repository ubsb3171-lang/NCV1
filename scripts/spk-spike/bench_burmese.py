#!/usr/bin/env python3
"""Offline, single-model-at-a-time speaker embedding benchmark for SLR80."""

import argparse
import hashlib
import json
import math
import platform
import random
import re
import statistics
import subprocess
import sys
import time
import zipfile
from pathlib import Path
from typing import Iterable

import numpy as np

from fetch_slr80_subset import DEFAULT_MAX_PER_SPEAKER, fetch_subset
from run_spike import cosine, eer_scores, frr_at_far

SAMPLE_RATE = 16_000
ENROLL_SECONDS = 20.0
BOOTSTRAP_RESAMPLES = 1000
SEED = 1729
NUM_THREADS = 1
SPEAKER_FILE = re.compile(r"^bur_([^_]+)_[^/]+\.wav$", re.IGNORECASE)
CONDITIONS = ("full", "first_1s", "first_2s", "first_4s", "noisy_4s")
MODEL_IDS = ("A", "B", "C", "D")
MODELS = {
    "A": "3dspeaker_speech_campplus_sv_zh-cn_16k-common.onnx",
    "B": "3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx",
    "C": "nemo_en_titanet_small.onnx",
    "D": "wespeaker_en_voxceleb_CAM++.onnx",
}
MODEL_SHA256 = {
    "A": "e6af4d4c444f3dab01d991bb9b7d5af98eb979e329f6c8880a19d5553561ed25",
    "B": "53cab20ba8f2eb2f6e2d89ecc18e88ef3222169b61b4419cbc13666744a4574b",
    "C": "ad4a1802485d8b34c722d2a9d04249662f2ece5d28a7a039063ca22f515a789e",
    "D": "00eddc01af58afef93d870df1138e41711619b4b7c1c505b48106ee003daa833",
}
SESSION_LIMITATION = (
    "SLR80 filenames (bur_<speaker>_<hash>.wav) and line_index_female.tsv contain no "
    "session, date, or device metadata; enrolment and test come from the same session; "
    "real use will be harder."
)


def scan_audio(audio_dir: Path) -> list[dict]:
    records = []
    for path in sorted(audio_dir.rglob("bur_*.wav")):
        match = SPEAKER_FILE.match(path.name)
        if match is None:
            continue
        records.append({"path": path.resolve(), "speaker": match.group(1)})
    if not records:
        raise ValueError(f"no SLR80 `bur_<speaker>_<hash>.wav` files under {audio_dir}")
    return records


def make_split_plan(
    records: Iterable[dict], enrollment_seconds: float = ENROLL_SECONDS, seed: int = SEED
) -> dict[str, dict[str, list[dict]]]:
    import soundfile as sf

    if enrollment_seconds <= 0:
        raise ValueError("enrollment_seconds must be positive")
    by_speaker: dict[str, list[dict]] = {}
    for record in records:
        path = Path(record["path"]).resolve()
        speaker = str(record["speaker"])
        if not speaker:
            raise ValueError(f"empty speaker id for {path.name}")
        raw_duration = record.get("duration")
        if raw_duration is not None:
            duration = float(raw_duration)
        else:
            info = sf.info(path)
            duration = info.frames / info.samplerate
        if not math.isfinite(duration) or duration <= 0:
            continue
        by_speaker.setdefault(speaker, []).append(
            {"path": path, "speaker": speaker, "duration": duration}
        )

    rng = random.Random(seed)
    plan = {}
    for speaker in sorted(by_speaker):
        clips = sorted(by_speaker[speaker], key=lambda item: str(item["path"]))
        rng.shuffle(clips)
        enroll = []
        test = []
        enrolled_seconds = 0.0
        for clip in clips:
            if enrolled_seconds < enrollment_seconds:
                enroll.append(clip)
                enrolled_seconds += clip["duration"]
            else:
                test.append(clip)
        if not test:
            raise ValueError(
                f"speaker {speaker} needs at least one test clip after "
                f"{enrollment_seconds:.1f}s enrollment"
            )
        if not enroll:
            raise ValueError(f"speaker {speaker} has no enrollment audio")
        enroll_paths = {clip["path"] for clip in enroll}
        test_paths = {clip["path"] for clip in test}
        if enroll_paths & test_paths:
            raise ValueError(f"speaker {speaker} has enrollment/test file overlap")
        plan[speaker] = {"enroll": enroll, "test": test}
    if len(plan) < 2:
        raise ValueError("at least two speakers with enrollment and test audio are required")
    return plan


def build_condition_trials(plan: dict) -> dict[str, list[dict]]:
    trials = {condition: [] for condition in CONDITIONS}
    for target in sorted(plan):
        for source in sorted(plan):
            same_speaker = target == source
            for record in plan[source]["test"]:
                base = {
                    "target": target,
                    "source_speaker": source,
                    "path": Path(record["path"]),
                    "same_speaker": same_speaker,
                }
                trials["full"].append({**base, "duration_limit": None})
                for condition, seconds in (
                    ("first_1s", 1.0),
                    ("first_2s", 2.0),
                    ("first_4s", 4.0),
                    ("noisy_4s", 4.0),
                ):
                    if record["duration"] >= seconds:
                        trials[condition].append(
                            {
                                **base,
                                "duration_limit": seconds,
                                "noisy": condition == "noisy_4s",
                            }
                        )
    return trials


def _read_audio(path: Path) -> np.ndarray:
    import soundfile as sf
    from scipy.signal import resample_poly

    samples, sample_rate = sf.read(path, dtype="float32", always_2d=True)
    mono = np.mean(samples, axis=1, dtype=np.float64).astype(np.float32)
    if sample_rate != SAMPLE_RATE:
        divisor = math.gcd(int(sample_rate), SAMPLE_RATE)
        mono = resample_poly(
            mono, SAMPLE_RATE // divisor, int(sample_rate) // divisor
        ).astype(np.float32)
    if mono.size == 0 or not np.isfinite(mono).all():
        raise ValueError(f"invalid or empty audio: {path.name}")
    return np.clip(mono, -1.0, 1.0)


def _fixed_noise(samples: np.ndarray, identity: str, snr_db: float = 10.0) -> np.ndarray:
    seed = int.from_bytes(hashlib.sha256(identity.encode("utf-8")).digest()[:8], "little")
    rng = np.random.default_rng(seed)
    noise = rng.standard_normal(samples.size, dtype=np.float32)
    signal_power = float(np.mean(np.square(samples, dtype=np.float64)))
    noise_power = float(np.mean(np.square(noise, dtype=np.float64)))
    if signal_power <= 0 or noise_power <= 0:
        raise ValueError("cannot add SNR noise to silent audio")
    noise *= math.sqrt(signal_power / (10 ** (snr_db / 10) * noise_power))
    return np.clip(samples + noise, -1.0, 1.0)


def _embed_timed(extractor, samples: np.ndarray) -> tuple[np.ndarray, float, float]:
    stream = extractor.create_stream()
    t0 = time.perf_counter()
    stream.accept_waveform(SAMPLE_RATE, samples)
    stream.input_finished()
    t1 = time.perf_counter()
    embedding = np.asarray(extractor.compute(stream), dtype=np.float64)
    t2 = time.perf_counter()
    norm = float(np.linalg.norm(embedding))
    if embedding.ndim != 1 or not embedding.size or not np.isfinite(embedding).all() or norm <= 0:
        raise ValueError("model returned an invalid embedding")
    return embedding / norm, (t1 - t0) * 1000.0, (t2 - t1) * 1000.0


def _embed(extractor, samples: np.ndarray) -> np.ndarray:
    return _embed_timed(extractor, samples)[0]


def _bootstrap_ci(groups: dict[str, tuple[list[float], list[float]]], seed: int) -> dict:
    speakers = sorted(groups)
    rng = np.random.default_rng(seed)
    eer_values = []
    frr_1_values = []
    frr_2_values = []
    for _ in range(BOOTSTRAP_RESAMPLES):
        selected = rng.choice(speakers, size=len(speakers), replace=True)
        genuine = []
        impostor = []
        for speaker in selected:
            group_genuine, group_impostor = groups[str(speaker)]
            genuine.extend(group_genuine)
            impostor.extend(group_impostor)
        if not genuine or not impostor:
            continue
        eer_values.append(_fast_eer_scores(genuine, impostor)[0])
        frr_1_values.append(_fast_frr_at_far(genuine, impostor, 0.01)[0])
        frr_2_values.append(_fast_frr_at_far(genuine, impostor, 0.02)[0])

    def interval(values: list[float]) -> list[float] | None:
        finite = [value for value in values if math.isfinite(value)]
        if not finite:
            return None
        return [float(np.percentile(finite, 2.5)), float(np.percentile(finite, 97.5))]

    return {
        "eer_95_ci": interval(eer_values),
        "frr_far_1_95_ci": interval(frr_1_values),
        "frr_far_2_95_ci": interval(frr_2_values),
        "speaker_resamples": BOOTSTRAP_RESAMPLES,
    }


def _fast_eer_scores(genuine: Iterable[float], impostor: Iterable[float]) -> tuple[float, float]:
    genuine_values = np.asarray(list(genuine), dtype=np.float64)
    impostor_values = np.asarray(list(impostor), dtype=np.float64)
    if not genuine_values.size or not impostor_values.size:
        return float("nan"), float("nan")
    thresholds = np.unique(np.concatenate([genuine_values, impostor_values]))
    sorted_genuine = np.sort(genuine_values)
    sorted_impostor = np.sort(impostor_values)
    frr = np.searchsorted(sorted_genuine, thresholds, side="left") / genuine_values.size
    far = (
        impostor_values.size
        - np.searchsorted(sorted_impostor, thresholds, side="left")
    ) / impostor_values.size
    index = int(np.argmin(np.abs(frr - far)))
    return float((frr[index] + far[index]) / 2), float(thresholds[index])


def _fast_frr_at_far_with_threshold(
    genuine: Iterable[float], impostor: Iterable[float], far_target: float
) -> tuple[float, float, float]:
    genuine_values = np.asarray(list(genuine), dtype=np.float64)
    impostor_values = np.asarray(list(impostor), dtype=np.float64)
    if not genuine_values.size or not impostor_values.size:
        return float("nan"), float("nan"), float("nan")
    thresholds = np.unique(np.concatenate([genuine_values, impostor_values]))
    sorted_genuine = np.sort(genuine_values)
    sorted_impostor = np.sort(impostor_values)
    frr = np.searchsorted(sorted_genuine, thresholds, side="left") / genuine_values.size
    far = (
        impostor_values.size
        - np.searchsorted(sorted_impostor, thresholds, side="left")
    ) / impostor_values.size
    valid = np.flatnonzero(far <= far_target)
    if not valid.size:
        return float(frr[-1]), float(far[-1]), float(thresholds[-1])
    index = int(valid[0])
    return float(frr[index]), float(far[index]), float(thresholds[index])


def _fast_frr_at_far(
    genuine: Iterable[float], impostor: Iterable[float], far_target: float
) -> tuple[float, float]:
    frr, far, _ = _fast_frr_at_far_with_threshold(genuine, impostor, far_target)
    return frr, far


def _clip_numeric_id(path: Path) -> int | None:
    parts = path.stem.split("_")
    if len(parts) >= 3 and parts[-1].isdigit():
        return int(parts[-1])
    return None


def _pearson_r(xs: list[float], ys: list[float]) -> float | None:
    if len(xs) < 3 or len(xs) != len(ys):
        return None
    x_arr = np.asarray(xs, dtype=np.float64)
    y_arr = np.asarray(ys, dtype=np.float64)
    x_std = float(np.std(x_arr))
    y_std = float(np.std(y_arr))
    if x_std <= 0 or y_std <= 0:
        return None
    return float(np.corrcoef(x_arr, y_arr)[0, 1])


def analyze_cross_clip_gap(plan: dict, scores: dict[tuple[str, Path], float]) -> dict:
    """Assess whether genuine cosine depends on clip order or filename hash proximity."""
    rows = []
    for speaker in sorted(plan):
        enroll = plan[speaker]["enroll"]
        test = plan[speaker]["test"]
        combined = sorted(
            [*enroll, *test],
            key=lambda item: (
                _clip_numeric_id(Path(item["path"])) or 0,
                Path(item["path"]).name,
            ),
        )
        rank_map = {Path(item["path"]): idx for idx, item in enumerate(combined)}
        enroll_paths = [Path(item["path"]) for item in enroll]
        enroll_ids = [_clip_numeric_id(p) for p in enroll_paths]
        have_ids = all(cid is not None for cid in enroll_ids)

        for record in test:
            path = Path(record["path"])
            key = (speaker, path)
            if key not in scores:
                continue
            score = float(scores[key])
            order_gap = min(abs(rank_map[path] - rank_map[ep]) for ep in enroll_paths)
            test_id = _clip_numeric_id(path)
            hash_gap = (
                min(abs(test_id - eid) for eid in enroll_ids if eid is not None)
                if have_ids and test_id is not None
                else None
            )
            rows.append(
                {
                    "speaker": speaker,
                    "path": path.name,
                    "score": score,
                    "order_gap": order_gap,
                    "hash_gap": hash_gap,
                }
            )

    scores_list = [r["score"] for r in rows]
    order_gaps = [float(r["order_gap"]) for r in rows]
    hash_rows = [r for r in rows if r["hash_gap"] is not None]
    hash_gaps = [float(r["hash_gap"]) for r in hash_rows]
    hash_scores = [r["score"] for r in hash_rows]

    def _split_halves(items: list[dict], key_name: str) -> tuple[float | None, float | None]:
        if len(items) < 2:
            return None, None
        ordered = sorted(items, key=lambda r: (r[key_name], r["speaker"], r["path"]))
        mid = len(ordered) // 2
        return (
            statistics.fmean(r["score"] for r in ordered[:mid]),
            statistics.fmean(r["score"] for r in ordered[mid:]),
        )

    near_order, far_order = _split_halves(rows, "order_gap")
    near_hash, far_hash = _split_halves(hash_rows, "hash_gap")
    return {
        "has_session_metadata": False,
        "limitation": SESSION_LIMITATION,
        "trial_count": len(rows),
        "mean_genuine_cosine": statistics.fmean(scores_list) if scores_list else None,
        "order_gap_pearson_r": _pearson_r(order_gaps, scores_list),
        "hash_gap_pearson_r": _pearson_r(hash_gaps, hash_scores),
        "near_order_half_mean_cosine": near_order,
        "far_order_half_mean_cosine": far_order,
        "near_hash_half_mean_cosine": near_hash,
        "far_hash_half_mean_cosine": far_hash,
    }


def analyze_speakers(
    trials: list[dict],
    scores: dict[tuple[str, Path], float],
    threshold_eer: float,
    threshold_far_1: float,
) -> dict:
    """Summarize per-speaker genuine score quality and false-reject concentration."""
    by_speaker: dict[str, list[float]] = {}
    for trial in trials:
        if not trial["same_speaker"]:
            continue
        key = (trial["target"], trial["path"])
        if key not in scores:
            continue
        by_speaker.setdefault(trial["target"], []).append(float(scores[key]))

    rows = []
    for speaker in sorted(by_speaker):
        vals = by_speaker[speaker]
        fn_eer = sum(1 for v in vals if v < threshold_eer)
        fn_far_1 = sum(1 for v in vals if v < threshold_far_1)
        rows.append(
            {
                "speaker": speaker,
                "genuine_trials": len(vals),
                "mean_genuine": statistics.fmean(vals),
                "min_genuine": min(vals),
                "p10_genuine": float(np.percentile(vals, 10)),
                "fn_at_eer": fn_eer,
                "fn_at_far_1": fn_far_1,
                "frr_at_far_1": fn_far_1 / len(vals),
            }
        )

    worst_speakers = sorted(
        rows,
        key=lambda r: (-r["fn_at_far_1"], -r["fn_at_eer"], r["mean_genuine"], r["speaker"]),
    )
    worst_by_mean = sorted(
        rows,
        key=lambda r: (r["mean_genuine"], r["min_genuine"], r["speaker"]),
    )
    total_fn_far_1 = sum(r["fn_at_far_1"] for r in rows)
    total_fn_eer = sum(r["fn_at_eer"] for r in rows)
    top3_far_1 = sum(r["fn_at_far_1"] for r in sorted(rows, key=lambda r: (-r["fn_at_far_1"], r["speaker"]))[:3])
    top3_eer = sum(r["fn_at_eer"] for r in sorted(rows, key=lambda r: (-r["fn_at_eer"], r["speaker"]))[:3])
    return {
        "speaker_count": len(rows),
        "threshold_eer": threshold_eer,
        "threshold_far_1": threshold_far_1,
        "total_fn_at_eer": total_fn_eer,
        "total_fn_at_far_1": total_fn_far_1,
        "top3_fn_share_at_eer": (top3_eer / total_fn_eer) if total_fn_eer > 0 else 0.0,
        "top3_fn_share_at_far_1": (top3_far_1 / total_fn_far_1) if total_fn_far_1 > 0 else 0.0,
        "worst_speakers": worst_speakers,
        "worst_by_mean_genuine": worst_by_mean,
    }


def _metrics(genuine: list[float], impostor: list[float]) -> tuple[float, float, float]:
    if len(genuine) + len(impostor) <= 512:
        eer = eer_scores(genuine, impostor)[0]
        frr_1 = frr_at_far(genuine, impostor, 0.01)[0]
        frr_2 = frr_at_far(genuine, impostor, 0.02)[0]
    else:
        eer = _fast_eer_scores(genuine, impostor)[0]
        frr_1 = _fast_frr_at_far(genuine, impostor, 0.01)[0]
        frr_2 = _fast_frr_at_far(genuine, impostor, 0.02)[0]
    return eer, frr_1, frr_2


def _metric_report(trials: list[dict], scores: dict[tuple[str, Path], float]) -> dict:
    groups: dict[str, tuple[list[float], list[float]]] = {}
    for target in sorted({trial["target"] for trial in trials}):
        target_trials = [trial for trial in trials if trial["target"] == target]
        genuine = [
            scores[(target, trial["path"])]
            for trial in target_trials
            if trial["same_speaker"]
        ]
        impostor = [
            scores[(target, trial["path"])]
            for trial in target_trials
            if not trial["same_speaker"]
        ]
        if genuine and impostor:
            groups[target] = (genuine, impostor)
    genuine = [score for same, different in groups.values() for score in same]
    impostor = [score for same, different in groups.values() for score in different]
    if not genuine or not impostor:
        return {
            "speakers": len(groups),
            "genuine_trials": len(genuine),
            "impostor_trials": len(impostor),
            "eer": None,
            "frr_far_1": None,
            "frr_far_2": None,
            "bootstrap": None,
        }
    eer, frr_1, frr_2 = _metrics(genuine, impostor)
    return {
        "speakers": len(groups),
        "genuine_trials": len(genuine),
        "impostor_trials": len(impostor),
        "eer": eer,
        "frr_far_1": frr_1,
        "frr_far_2": frr_2,
        "mean_same_speaker": statistics.fmean(genuine),
        "mean_different_speaker": statistics.fmean(impostor),
        "bootstrap": _bootstrap_ci(groups, SEED),
    }


def evaluate_model(model_path: Path, plan: dict, model_id: str) -> dict:
    import psutil
    import sherpa_onnx

    model_sha256 = verify_model_sha256(model_path, model_id)
    process = psutil.Process()
    rss_before = process.memory_info().rss / (1024 * 1024)
    model_bytes = model_path.stat().st_size
    start = time.perf_counter()
    extractor = sherpa_onnx.SpeakerEmbeddingExtractor(
        sherpa_onnx.SpeakerEmbeddingExtractorConfig(
            model=str(model_path), num_threads=1, provider="cpu"
        )
    )
    load_seconds = time.perf_counter() - start
    rss_after_load = process.memory_info().rss / (1024 * 1024)

    all_paths = {
        record["path"]
        for speaker in plan.values()
        for split in ("enroll", "test")
        for record in speaker[split]
    }
    audio = {path: _read_audio(path) for path in sorted(all_paths)}
    embeddings: dict[tuple[Path, str], np.ndarray] = {}
    latencies_by_duration: list[tuple[float, float]] = []
    for path in sorted(all_paths):
        original = audio[path]
        variants = [("full", original)]
        for condition, seconds in (("first_2s", 2.0), ("first_4s", 4.0)):
            count = int(seconds * SAMPLE_RATE)
            if original.size >= count:
                variants.append((condition, original[:count]))
        four_seconds = int(4.0 * SAMPLE_RATE)
        if original.size >= four_seconds:
            clean = original[:four_seconds]
            variants.append(("noisy_4s", _fixed_noise(clean, path.name)))
        for condition, samples in variants:
            start = time.perf_counter()
            embedding = _embed(extractor, samples)
            elapsed_ms = (time.perf_counter() - start) * 1000
            embeddings[(path, condition)] = embedding
            duration = len(samples) / SAMPLE_RATE
            if 2.0 <= duration <= 4.0:
                latencies_by_duration.append((duration, elapsed_ms))

    centroids = {}
    for speaker in sorted(plan):
        enrolled = [
            embeddings[(record["path"], "full")]
            for record in plan[speaker]["enroll"]
        ]
        centroid = np.mean(np.stack(enrolled), axis=0)
        norm = float(np.linalg.norm(centroid))
        if not math.isfinite(norm) or norm <= 0:
            raise ValueError(f"invalid enrollment centroid for {speaker}")
        centroids[speaker] = centroid / norm

    trial_plan = build_condition_trials(plan)
    condition_reports = {}
    for condition, trials in trial_plan.items():
        scores: dict[tuple[str, Path], float] = {}
        filtered = []
        for trial in trials:
            path = trial["path"]
            if (path, condition) not in embeddings:
                continue
            filtered.append(trial)
            key = (trial["target"], path)
            scores[key] = cosine(centroids[trial["target"]], embeddings[(path, condition)])
        report = _metric_report(filtered, scores)
        if condition == "full":
            self_scores = [
                cosine(embeddings[(path, "full")], embeddings[(path, "full")])
                for path in sorted(all_paths)
            ]
            report["self_score_min"] = min(self_scores)
        if report["genuine_trials"] and report["impostor_trials"]:
            if report["mean_same_speaker"] <= report["mean_different_speaker"]:
                raise ValueError(
                    f"sanity check failed for {condition}: same-speaker mean "
                    f"{report['mean_same_speaker']:.6f} <= different-speaker mean "
                    f"{report['mean_different_speaker']:.6f}"
                )
        condition_reports[condition] = report

    durations = [item[0] for item in latencies_by_duration]
    latencies = [item[1] for item in latencies_by_duration]
    rss_after_runs = process.memory_info().rss / (1024 * 1024)
    result = {
        "model_id": model_id,
        "model_file": model_path.name,
        "model_bytes": model_bytes,
        "model_sha256": model_sha256,
        "model_load_seconds": load_seconds,
        "rss_before_mb": rss_before,
        "rss_after_load_mb": rss_after_load,
        "rss_increase_mb": rss_after_load - rss_before,
        "rss_after_runs_mb": rss_after_runs,
        "latency_2_to_4_seconds": {
            "count": len(latencies),
            "p50_ms": float(np.percentile(latencies, 50)) if latencies else None,
            "p95_ms": float(np.percentile(latencies, 95)) if latencies else None,
        },
        "condition_metrics": condition_reports,
    }
    return result


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def verify_model_sha256(model_path: Path, model_id: str) -> str:
    expected = MODEL_SHA256.get(model_id)
    if expected is None:
        raise ValueError(f"unknown model id: {model_id}")
    actual = _sha256(model_path)
    if actual != expected:
        raise ValueError(
            f"model SHA-256 mismatch for {model_id}: "
            f"expected {expected}, got {actual}"
        )
    return actual


def _extract_archive(archive: Path, audio_dir: Path) -> int:
    audio_dir.mkdir(parents=True, exist_ok=True)
    count = 0
    with zipfile.ZipFile(archive) as source:
        for item in source.infolist():
            name = Path(item.filename).name
            if item.is_dir() or SPEAKER_FILE.match(name) is None:
                continue
            destination = audio_dir / name
            if destination.exists():
                raise ValueError(f"duplicate SLR80 audio basename: {name}")
            with source.open(item) as incoming, destination.open("wb") as outgoing:
                while True:
                    chunk = incoming.read(1024 * 1024)
                    if not chunk:
                        break
                    outgoing.write(chunk)
            count += 1
    return count


def _run_isolated(model_id: str, script: Path, args: list[str]) -> int:
    command = [sys.executable, str(script), "--model-id", model_id, *args]
    return subprocess.run(command, check=False).returncode


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model-id", choices=("A", "C"))
    parser.add_argument("--model", type=Path)
    parser.add_argument("--data-dir", type=Path, default=Path(__file__).with_name("data"))
    parser.add_argument("--audio-dir", type=Path)
    parser.add_argument("--results", type=Path, default=Path(__file__).with_name("results"))
    parser.add_argument("--all", action="store_true", help="Run A then C in separate processes")
    parser.add_argument(
        "--fetch-subset",
        action="store_true",
        help="Ensure 30-WAV-per-speaker SLR80 subset is extracted via remotezip before benchmarking",
    )
    args = parser.parse_args()
    script = Path(__file__).resolve()
    if args.all:
        if args.fetch_subset:
            data_dir = args.data_dir.resolve()
            fetch_subset(
                audio_dir=(args.audio_dir or data_dir / "audio").resolve(),
                manifest_path=data_dir / "slr80_subset_manifest.json",
                max_per_speaker=DEFAULT_MAX_PER_SPEAKER,
                seed=SEED,
            )
        for model_id in ("A", "C"):
            print(f"\n=== Starting model {model_id} in a fresh process ===", flush=True)
            status = _run_isolated(
                model_id,
                script,
                ["--data-dir", str(args.data_dir), "--results", str(args.results)],
            )
            if status:
                print(f"Model {model_id} failed with exit code {status}; continuing.", flush=True)
        return 0
    if not args.model_id or args.model is not None:
        parser.error("provide --model-id A|C; models are run separately")

    data_dir = args.data_dir.resolve()
    audio_dir = (args.audio_dir or data_dir / "audio").resolve()
    manifest_path = data_dir / "slr80_subset_manifest.json"
    archive = data_dir / "my_mm_female.zip"
    if args.fetch_subset or (not audio_dir.is_dir() or not any(audio_dir.rglob("bur_*.wav"))):
        if archive.is_file() and not args.fetch_subset:
            count = _extract_archive(archive, audio_dir)
            print(f"Extracted audio files: {count}")
        else:
            fetch_subset(
                audio_dir=audio_dir,
                manifest_path=manifest_path,
                max_per_speaker=DEFAULT_MAX_PER_SPEAKER,
                seed=SEED,
            )
    records = scan_audio(audio_dir)
    plan = make_split_plan(records)
    model_path = Path(__file__).with_name("models") / {
        "A": "3dspeaker_speech_campplus_sv_zh-cn_16k-common.onnx",
        "C": "nemo_en_titanet_small.onnx",
    }[args.model_id]
    if not model_path.is_file():
        parser.error(f"model file not found: {model_path}")
    result = evaluate_model(model_path, plan, args.model_id)
    result["seed"] = SEED
    result["speaker_count"] = len(plan)
    result["dataset_audio_files"] = len(records)
    result["cpu"] = platform.processor() or platform.machine()
    result["python"] = sys.version.split()[0]
    result["numpy"] = np.__version__
    if manifest_path.is_file():
        subset_manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        result["subset"] = {
            "dataset": subset_manifest.get("dataset"),
            "primary_url": subset_manifest.get("primary_url"),
            "fallback_url": subset_manifest.get("fallback_url"),
            "rule": subset_manifest.get("rule"),
            "speaker_count": subset_manifest.get("speaker_count"),
            "speaker_counts": subset_manifest.get("speaker_counts"),
            "total_selected": subset_manifest.get("total_selected"),
            "files": [item["filename"] for item in subset_manifest.get("files", [])],
        }
    else:
        result["subset"] = {
            "rule": {
                "max_wavs_per_speaker": DEFAULT_MAX_PER_SPEAKER,
                "seed": SEED,
                "note": "No slr80_subset_manifest.json found; scanned local audio_dir directly.",
            },
            "files": [record["path"].name for record in records],
        }
    results_dir = args.results.resolve()
    results_dir.mkdir(parents=True, exist_ok=True)
    result_path = results_dir / f"model-{args.model_id}.json"
    result_path.write_text(json.dumps(result, indent=2), encoding="utf-8")
    _write_markdown_report(results_dir)
    print(f"Model {args.model_id}: {result['model_file']}")
    print(f"SHA-256: {result['model_sha256']}")
    print(f"Speakers: {result['speaker_count']}; audio files: {result['dataset_audio_files']}")
    for condition, metrics in result["condition_metrics"].items():
        print(
            f"{condition}: EER={metrics['eer']} FRR@1%={metrics['frr_far_1']} "
            f"FRR@2%={metrics['frr_far_2']} "
            f"speakers={metrics['speakers']} genuine={metrics['genuine_trials']} "
            f"impostor={metrics['impostor_trials']}"
        )
    latency = result["latency_2_to_4_seconds"]
    print(
        f"load_s={result['model_load_seconds']:.3f}, "
        f"latency_2_to_4_p50_ms={latency['p50_ms']}, "
        f"latency_2_to_4_p95_ms={latency['p95_ms']}, "
        f"RSS_delta_mb={result['rss_increase_mb']:.2f}"
    )
    print(f"Saved metrics JSON: {result_path}")
    return 0


def _write_markdown_report(results_dir: Path, revision: str | None = None) -> Path:
    models = []
    suffix = f"-{revision}" if revision else ""
    for model_id in ("A", "B", "C", "D"):
        path = results_dir / f"model-{model_id}{suffix}.json"
        if path.is_file():
            models.append(json.loads(path.read_text(encoding="utf-8")))

    lines = ["# SLR80 Burmese Speaker-Embedding Benchmark Report", ""]
    for data in models:
        lat = data.get("latency_2_to_4_seconds", {})
        lines.extend(
            [
                f"## Model {data['model_id']}: `{data['model_file']}`",
                "",
                f"- SHA-256: `{data['model_sha256']}`",
                f"- Speakers: {data['speaker_count']}, Audio files: {data['dataset_audio_files']}",
                f"- num_threads={data.get('num_threads', NUM_THREADS)}",
                f"- Load time: {data['model_load_seconds']:.3f} s, RSS delta: {data['rss_increase_mb']:.2f} MB",
                f"- Latency (2–4 s clips, n={lat.get('count', 0)}): "
                f"p50={lat.get('p50_ms'):.2f} ms, p95={lat.get('p95_ms'):.2f} ms"
                if lat.get("p50_ms") is not None
                else "- Latency: N/A",
                f"- fbank/model total: feature p50={lat.get('feature_p50_ms')} ms, "
                f"model p50={lat.get('model_p50_ms')} ms, "
                f"total p50={lat.get('total_p50_ms')} ms"
                if lat.get("feature_p50_ms") is not None
                else "- fbank/model total: N/A",
                "",
                "| Condition | EER | FRR@1% FAR | FRR@2% FAR | Genuine | Impostor |",
                "|---|---:|---:|---:|---:|---:|",
            ]
        )
        for condition, metrics in data.get("condition_metrics", {}).items():
            eer = f"{metrics['eer'] * 100:.2f}%" if metrics.get("eer") is not None else "N/A"
            f1 = f"{metrics['frr_far_1'] * 100:.2f}%" if metrics.get("frr_far_1") is not None else "N/A"
            f2 = f"{metrics['frr_far_2'] * 100:.2f}%" if metrics.get("frr_far_2") is not None else "N/A"
            lines.append(
                f"| `{condition}` | {eer} | {f1} | {f2} | "
                f"{metrics.get('genuine_trials', 0)} | {metrics.get('impostor_trials', 0)} |"
            )
            bootstrap = metrics.get("bootstrap")
            if bootstrap:
                lines.extend(
                    [
                        "",
                        f"95% CI for `{condition}`:",
                        f"- EER: `{bootstrap.get('eer_95_ci')}`",
                        f"- FRR@1% FAR: `{bootstrap.get('frr_far_1_95_ci')}`",
                        f"- FRR@2% FAR: `{bootstrap.get('frr_far_2_95_ci')}`",
                    ]
                )
            analysis = metrics.get("speaker_analysis")
            if analysis:
                lines.extend(["", "Speaker analysis:"])
                for speaker in analysis.get("worst_speakers", []):
                    lines.append(
                        f"- speaker `{speaker.get('speaker')}`: "
                        f"genuine={speaker.get('genuine_trials')}, "
                        f"FN@1% FAR={speaker.get('fn_at_far_1')}"
                    )
        lines.append("")

        gap = data.get("cross_clip_gap")
        if gap:
            lines.extend(
                [
                    "## Cross-Clip Gap",
                    "",
                    f"- Limitation: {gap.get('limitation')}",
                    f"- Session metadata: {gap.get('has_session_metadata')}",
                    "",
                ]
            )

    subset = next((data.get("subset") for data in models if data.get("subset")), None)
    if subset:
        lines.extend(
            [
                "## Subset Rule & File List",
                "",
                f"- Rule: `{json.dumps(subset.get('rule', {}))}`",
            ]
        )
        if subset.get("primary_url"):
            lines.append(f"- Primary URL: {subset['primary_url']}")
        if subset.get("fallback_url"):
            lines.append(f"- Fallback URL: {subset['fallback_url']}")
        if subset.get("speaker_counts"):
            lines.append(f"- Speakers ({subset.get('speaker_count')}): `{json.dumps(subset['speaker_counts'])}`")
        files = subset.get("files", [])
        lines.extend(["", f"### Selected Files ({len(files)})", ""])
        lines.extend(f"- `{name}`" for name in files)
        lines.append("")

    report_path = results_dir / (
        f"burmese_benchmark_report_{revision}.md" if revision else "burmese_benchmark_report.md"
    )
    report_path.write_text("\n".join(lines), encoding="utf-8")
    return report_path


if __name__ == "__main__":
    raise SystemExit(main())
