import argparse
import csv
import json
from datetime import datetime
import os
import time
import tempfile
from pathlib import Path
from typing import Iterable

import numpy as np

MIN_PROTOCOL = {
    "owner": {
        "mixed": 40,
        "burmese": 40,
        "english": 40,
        "short": 30,
        "6ft": 30,
        "nova": 30,
        "tv": 30,
    },
    "other_per_speaker": 40,
    "media": 30,
    "latency_2_4": 30,
}

MANIFEST_COLUMNS = {"path", "split", "speaker", "condition", "voiced_seconds"}
SPLITS = {"enroll", "dev", "test"}
ROLES = {"owner", "other", "media"}
REPORT_ONLY_CONDITIONS = {"nova"}


def infer_role(speaker: str) -> str:
    normalized = speaker.strip().lower()
    if normalized == "owner":
        return "owner"
    if normalized == "media":
        return "media"
    return "other"


def cosine(a: np.ndarray, b: np.ndarray) -> float:
    a = np.asarray(a, dtype=np.float64)
    b = np.asarray(b, dtype=np.float64)
    denom = float(np.linalg.norm(a) * np.linalg.norm(b))
    return 0.0 if denom == 0 else float(np.dot(a, b) / denom)


def eer_scores(genuine: Iterable[float], impostor: Iterable[float]) -> tuple[float, float]:
    genuine = np.asarray(list(genuine), dtype=np.float64)
    impostor = np.asarray(list(impostor), dtype=np.float64)
    if genuine.size == 0 or impostor.size == 0:
        return float("nan"), float("nan")
    thresholds = np.unique(np.concatenate([genuine, impostor]))
    best = (float("inf"), 0.0)
    for threshold in thresholds:
        frr = float(np.mean(genuine < threshold))
        far = float(np.mean(impostor >= threshold))
        value = abs(frr - far)
        if value < best[0]:
            best = (value, float(threshold))
    threshold = best[1]
    frr = float(np.mean(genuine < threshold))
    far = float(np.mean(impostor >= threshold))
    return float((frr + far) / 2), threshold


def frr_at_far(genuine: Iterable[float], impostor: Iterable[float], far_target: float) -> tuple[float, float]:
    genuine = np.asarray(list(genuine), dtype=np.float64)
    impostor = np.asarray(list(impostor), dtype=np.float64)
    if genuine.size == 0 or impostor.size == 0:
        return float("nan"), float("nan")
    thresholds = np.unique(np.concatenate([genuine, impostor]))
    chosen = thresholds[0]
    observed = 1.0
    for threshold in thresholds:
        far = float(np.mean(impostor >= threshold))
        if far <= far_target:
            chosen = float(threshold)
            observed = far
            break
    frr = float(np.mean(genuine < chosen))
    return frr, observed


def bootstrap_frr_ci(
    genuine: Iterable[float], threshold: float, resamples: int = 1000, seed: int = 1729
) -> tuple[float, float]:
    values = np.asarray(list(genuine), dtype=np.float64)
    if values.size == 0:
        return float("nan"), float("nan")
    rng = np.random.default_rng(seed)
    estimates = np.asarray([
        np.mean(rng.choice(values, size=len(values), replace=True) < threshold)
        for _ in range(resamples)
    ])
    return float(np.percentile(estimates, 2.5)), float(np.percentile(estimates, 97.5))


def bootstrap_eer_ci(
    genuine: Iterable[float], impostor: Iterable[float], resamples: int = 1000, seed: int = 1729
) -> tuple[float, float]:
    genuine_values = np.asarray(list(genuine), dtype=np.float64)
    impostor_values = np.asarray(list(impostor), dtype=np.float64)
    if genuine_values.size == 0 or impostor_values.size == 0:
        return float("nan"), float("nan")
    rng = np.random.default_rng(seed)
    estimates = np.asarray([
        eer_scores(
            rng.choice(genuine_values, size=len(genuine_values), replace=True),
            rng.choice(impostor_values, size=len(impostor_values), replace=True),
        )[0]
        for _ in range(resamples)
    ])
    return float(np.percentile(estimates, 2.5)), float(np.percentile(estimates, 97.5))


def underpowered(count: int, minimum: int) -> bool:
    return count < minimum


def guard_dev_test_split(dev_paths: Iterable[Path], test_paths: Iterable[Path]) -> None:
    dev = {p.resolve() for p in dev_paths}
    test = {p.resolve() for p in test_paths}
    overlap = dev & test
    if overlap:
        names = ", ".join(sorted(str(p) for p in overlap))
        raise ValueError(f"dev/test split leakage: {names}")


def load_manifest(manifest_path: Path, data_root: Path) -> list[dict]:
    root = data_root.resolve()
    trials = []
    seen_paths: set[Path] = set()
    speaker_roles: dict[str, str] = {}
    with manifest_path.open("r", encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        if reader.fieldnames is None or not MANIFEST_COLUMNS.issubset(reader.fieldnames):
            raise ValueError(f"manifest must contain columns: {', '.join(sorted(MANIFEST_COLUMNS))}")
        for line, row in enumerate(reader, 2):
            try:
                split = row["split"].strip().lower()
                speaker = row["speaker"].strip()
                role = (row.get("role") or "").strip().lower() or infer_role(speaker)
                condition = row["condition"].strip().lower()
                voiced_seconds = float(row["voiced_seconds"])
                candidate = Path(row["path"])
                path = (root / candidate).resolve() if not candidate.is_absolute() else candidate.resolve()
                path.relative_to(root)
            except (AttributeError, OSError, ValueError) as exc:
                raise ValueError(f"invalid manifest row {line}: {exc}") from exc
            if split not in SPLITS:
                raise ValueError(f"invalid split on manifest row {line}: {split}")
            if not speaker:
                raise ValueError(f"speaker is required on manifest row {line}")
            if role not in ROLES:
                raise ValueError(f"invalid role on manifest row {line}: {role}")
            if speaker in speaker_roles and speaker_roles[speaker] != role:
                raise ValueError(f"inconsistent role for speaker on manifest row {line}: {speaker}")
            if not condition:
                raise ValueError(f"condition is required on manifest row {line}")
            if not np.isfinite(voiced_seconds) or voiced_seconds < 0:
                raise ValueError(f"invalid voiced_seconds on manifest row {line}")
            if path in seen_paths:
                raise ValueError(f"duplicate recording in manifest: {path}")
            if not path.is_file():
                raise ValueError(f"recording does not exist: {path}")
            seen_paths.add(path)
            speaker_roles[speaker] = role
            trials.append({
                "path": path,
                "split": split,
                "speaker": speaker,
                "role": role,
                "condition": condition,
                "voiced_seconds": voiced_seconds,
            })
    owner_speakers = {trial["speaker"] for trial in trials if trial["role"] == "owner"}
    if len(owner_speakers) > 1:
        raise ValueError("manifest must identify exactly one owner speaker")
    return trials


def uncertainty_fraction(scores: Iterable[float], threshold: float, delta: float = 0.05) -> float:
    scores = np.asarray(list(scores), dtype=np.float64)
    if scores.size == 0:
        return 0.0
    return float(np.mean(np.abs(scores - threshold) <= delta))


def finite_or_none(value: float) -> float | None:
    return float(value) if np.isfinite(value) else None


def format_metric(value: float | None) -> str:
    return f"{value:.4f}" if value is not None else "n/a"


def apply_criteria(owner_frr: float, mixed_frr: float, other_far: float, media_far: float,
                   p95_latency_ms: float, rss_delta_mb: float, criteria: dict,
                   inconclusive: bool = False, reasons: list[str] | None = None) -> tuple[str, list[str]]:
    reasons = list(reasons or [])
    if inconclusive:
        return "INCONCLUSIVE", reasons
    failures = []
    if not np.isfinite(owner_frr) or owner_frr > criteria["owner_frr_overall_max"]:
        failures.append("owner FRR overall exceeds threshold")
    if not np.isfinite(mixed_frr) or mixed_frr > criteria["owner_frr_mixed_max"]:
        failures.append("owner FRR mixed-language exceeds threshold")
    if not np.isfinite(other_far) or other_far > criteria["far_speaker_far_max"]:
        failures.append("household-speaker FAR exceeds threshold")
    if not np.isfinite(media_far) or media_far > criteria["media_far_max"]:
        failures.append("media FAR exceeds threshold")
    if not np.isfinite(p95_latency_ms) or p95_latency_ms > criteria["p95_embedding_latency_ms_max"]:
        failures.append("p95 embedding latency exceeds threshold")
    if not np.isfinite(rss_delta_mb) or rss_delta_mb > criteria["rss_delta_mb_max"]:
        failures.append("RSS delta exceeds threshold")
    return ("NO-GO" if failures else "GO"), failures


def load_embeddings(model_path: Path, wav_paths: list[Path], num_threads: int = 1) -> tuple[list[np.ndarray], dict]:
    import psutil
    import soundfile as sf
    import sherpa_onnx

    process = psutil.Process(os.getpid())
    rss_before = process.memory_info().rss / 1024 / 1024
    start = time.perf_counter()
    config = sherpa_onnx.SpeakerEmbeddingExtractorConfig(model=str(model_path), num_threads=num_threads)
    extractor = sherpa_onnx.SpeakerEmbeddingExtractor(config)
    model_load_s = time.perf_counter() - start
    rss_after_load = process.memory_info().rss / 1024 / 1024
    embeddings = []
    latencies = []
    durations = []
    peak_rss = process.memory_info().rss
    for wav in wav_paths:
        audio, sr = sf.read(wav, dtype="float32")
        if audio.ndim > 1:
            audio = np.mean(audio, axis=1)
        if sr != 16000:
            import scipy.signal
            audio = scipy.signal.resample_poly(audio, 16000, sr).astype(np.float32)
        duration = len(audio) / 16000
        durations.append(duration)
        start = time.perf_counter()
        stream = extractor.create_stream()
        stream.accept_waveform(16000, audio)
        stream.input_finished()
        embedding = np.asarray(extractor.compute(stream), dtype=np.float32)
        embedding /= np.linalg.norm(embedding) or 1.0
        embeddings.append(embedding)
        latencies.append((time.perf_counter() - start) * 1000)
        peak_rss = max(peak_rss, process.memory_info().rss)
    rss_after_runs = process.memory_info().rss / 1024 / 1024
    stats = {
        "rss_before_mb": rss_before,
        "rss_after_load_mb": rss_after_load,
        "rss_delta_mb": rss_after_load - rss_before,
        "rss_after_runs_mb": rss_after_runs,
        "peak_rss_mb": peak_rss / 1024 / 1024,
        "model_load_s": model_load_s,
        "latencies_ms": latencies,
        "durations_s": durations,
    }
    return embeddings, stats


def latency_buckets(durations: list[float], latencies: list[float]) -> dict:
    buckets = {"0-1": (0, 1), "1-2": (1, 2), "2-4": (2, 4), "4+": (4, float("inf"))}
    report = {}
    for name, (low, high) in buckets.items():
        values = [lat for duration, lat in zip(durations, latencies) if low <= duration < high]
        report[name] = {
            "count": len(values),
            "underpowered": underpowered(len(values), MIN_PROTOCOL["latency_2_4"]),
            "mean_ms": float(np.mean(values)) if values else None,
            "p50_ms": float(np.percentile(values, 50)) if values else None,
            "p95_ms": float(np.percentile(values, 95)) if values else None,
        }
    return report


def _sidecar_time(path: Path, metadata: dict) -> tuple[float, str]:
    raw = metadata.get("timestamp")
    if isinstance(raw, str):
        try:
            parsed = datetime.fromisoformat(raw.replace("Z", "+00:00"))
            return parsed.timestamp(), raw
        except ValueError:
            pass
    return path.stat().st_mtime, str(raw or "")


def build_recorder_trials(
    recorder_dir: Path,
    enroll_seconds: float = 20.0,
    impostor_dir: Path | None = None,
) -> list[dict]:
    recorder_dir = recorder_dir.resolve()
    if not recorder_dir.is_dir():
        raise ValueError(f"recorder directory does not exist: {recorder_dir}")

    owner_clips: list[dict] = []
    household_clips: list[dict] = []
    for wav in sorted(recorder_dir.rglob("utt-*.wav")):
        sidecar = wav.with_suffix(".json")
        if not sidecar.is_file():
            continue
        try:
            metadata = json.loads(sidecar.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        if not isinstance(metadata, dict):
            continue
        if metadata.get("route") != "processed":
            continue
        try:
            voiced_ms = float(metadata.get("voicedMs"))
        except (TypeError, ValueError):
            continue
        if not np.isfinite(voiced_ms) or voiced_ms < 0:
            continue
        time_key, timestamp = _sidecar_time(wav, metadata)
        tag = str(metadata.get("tag") or "").strip().casefold()
        language = str(metadata.get("language") or "unknown").strip().casefold()
        folder_text = " ".join(wav.parts).casefold()
        if "6ft" in folder_text or str(metadata.get("distance") or "").casefold() == "6ft":
            condition = "6ft"
        elif "tv" in folder_text or str(metadata.get("tv") or "").casefold() == "true":
            condition = "tv"
        elif bool(metadata.get("ttsOverlap")) or bool(metadata.get("nova")):
            condition = "nova"
        elif voiced_ms < 1200:
            condition = "short"
        else:
            condition = language
        trial = {
            "path": wav.resolve(),
            "speaker": "Owner" if tag == "owner" else "Other person",
            "role": "owner" if tag == "owner" else "other",
            "condition": condition,
            "voiced_seconds": voiced_ms / 1000,
            "_time": time_key,
            "_timestamp": timestamp,
        }
        if tag == "owner":
            owner_clips.append(trial)
        elif tag == "other person":
            household_clips.append(trial)

    owner_clips.sort(key=lambda trial: (trial["_time"], str(trial["path"])))
    household_clips.sort(key=lambda trial: (trial["_time"], str(trial["path"])))

    enrolled: set[Path] = set()
    voiced = 0.0
    for trial in owner_clips:
        if voiced >= enroll_seconds:
            break
        enrolled.add(trial["path"])
        voiced += trial["voiced_seconds"]

    trials: list[dict] = []
    for trial in owner_clips:
        public = dict(trial)
        public.pop("_time", None)
        public.pop("_timestamp", None)
        if trial["path"] in enrolled:
            public["split"] = "enroll"
        elif trial["voiced_seconds"] >= 1.5:
            public["split"] = "test"
        else:
            continue
        trials.append(public)

    genuine_test = [trial for trial in trials if trial["split"] == "test"]
    for index, trial in enumerate(genuine_test):
        trial["split"] = "dev" if index < len(genuine_test) // 2 else "test"

    household_test = [
        dict(trial) for trial in household_clips
        if trial["voiced_seconds"] >= 0
    ]
    household_test.sort(key=lambda trial: trial["_time"])
    for index, trial in enumerate(household_test):
        trial.pop("_time", None)
        trial.pop("_timestamp", None)
        trial["split"] = "dev" if index < len(household_test) // 2 else "test"
        trials.append(trial)

    if impostor_dir is not None and impostor_dir.is_dir():
        public = sorted(impostor_dir.rglob("*.wav"))
        owner_noise = [trial["path"] for trial in owner_clips]
        mixed_dir = Path(tempfile.mkdtemp(prefix="recorder-public-"))
        for index, wav in enumerate(public):
            mixed_path = wav.resolve()
            if owner_noise:
                try:
                    import random
                    import soundfile as sf

                    voice, voice_rate = sf.read(wav, dtype="float32")
                    if voice.ndim > 1:
                        voice = np.mean(voice, axis=1)
                    noise_source = random.Random(1729 + index).choice(owner_noise)
                    noise, noise_rate = sf.read(noise_source, dtype="float32")
                    if noise.ndim > 1:
                        noise = np.mean(noise, axis=1)
                    if voice_rate != noise_rate:
                        import scipy.signal
                        noise = scipy.signal.resample_poly(noise, voice_rate, noise_rate).astype(np.float32)
                    length = len(voice)
                    rng = random.Random(1729 + index)
                    if len(noise) > length:
                        start = rng.randint(0, len(noise) - length)
                        noise = noise[start:start + length]
                    elif len(noise) < length:
                        repeats = int(np.ceil(length / len(noise)))
                        noise = np.resize(noise, repeats * len(noise))[:length]
                    voice_rms = float(np.sqrt(np.mean(np.square(voice))) or 1.0)
                    noise_rms = float(np.sqrt(np.mean(np.square(noise))) or 1.0)
                    mixed = voice + noise * (voice_rms / max(noise_rms, 1e-6)) * 0.25
                    mixed_path = mixed_dir / f"{index:04d}-{wav.name}"
                    sf.write(mixed_path, mixed, voice_rate)
                except (OSError, ImportError, ValueError, TypeError):
                    mixed_path = wav.resolve()
            trials.append({
                "path": mixed_path,
                "split": "dev" if index < len(public) // 2 else "test",
                "speaker": "public",
                "role": "media",
                "condition": "public",
                "voiced_seconds": 1.0,
                "_noise_source_count": len(owner_noise),
            })
    return trials


def evaluate_model(
    model: Path, trials: list[dict], embeddings: list[np.ndarray], stats: dict, criteria: dict
) -> dict:
    if len(trials) != len(embeddings):
        raise ValueError("embedding count does not match manifest")
    embedding_by_path = {trial["path"]: embedding for trial, embedding in zip(trials, embeddings)}
    role_for = lambda trial: trial.get("role") or infer_role(trial["speaker"])
    minimum_voiced = criteria["owner_min_voiced_seconds"]
    enroll_owner = [embedding_by_path[t["path"]] for t in trials
                    if t["split"] == "enroll" and role_for(t) == "owner"
                    and t["voiced_seconds"] >= minimum_voiced]
    dev_owner_trials = [t for t in trials
                        if t["split"] == "dev" and role_for(t) == "owner"
                        and t["voiced_seconds"] >= minimum_voiced]
    dev_impostor_trials = [t for t in trials
                           if t["split"] == "dev" and role_for(t) != "owner"]
    if not enroll_owner or not dev_owner_trials or not dev_impostor_trials:
        raise ValueError("missing owner enrollment or dev owner/impostor trials")
    centroid = np.mean(np.asarray(enroll_owner), axis=0)
    centroid /= np.linalg.norm(centroid) or 1.0
    score = lambda trial: cosine(centroid, embedding_by_path[trial["path"]])
    dev_genuine = [score(t) for t in dev_owner_trials]
    dev_impostor = [score(t) for t in dev_impostor_trials]
    dev_eer, threshold = eer_scores(dev_genuine, dev_impostor)
    if not np.isfinite(threshold):
        raise ValueError("dev scores cannot select a threshold")

    test_trials = [t for t in trials if t["split"] == "test"]
    owner_long = [t for t in test_trials
                  if role_for(t) == "owner" and t["condition"] != "short"
                  and t["condition"] not in REPORT_ONLY_CONDITIONS
                  and t["voiced_seconds"] >= minimum_voiced]
    mixed_owner = [t for t in owner_long if t["condition"] == "mixed"]
    other_trials = [t for t in test_trials if role_for(t) == "other"]
    media_trials = [t for t in test_trials if role_for(t) == "media"]
    owner_scores = [score(t) for t in owner_long]
    mixed_scores = [score(t) for t in mixed_owner]
    other_scores = [score(t) for t in other_trials]
    media_scores = [score(t) for t in media_trials]
    short_scores = [
        score(t) for t in test_trials
        if role_for(t) == "owner" and t["condition"] == "short"
        and t["voiced_seconds"] < minimum_voiced
    ]
    owner_frr = float(np.mean(np.asarray(owner_scores) < threshold)) if owner_scores else float("nan")
    mixed_frr = float(np.mean(np.asarray(mixed_scores) < threshold)) if mixed_scores else float("nan")
    other_far = float(np.mean(np.asarray(other_scores) >= threshold)) if other_scores else float("nan")
    media_far = float(np.mean(np.asarray(media_scores) >= threshold)) if media_scores else float("nan")

    condition_metrics = {}
    underpowered_cells = {}
    reasons = []
    for condition, minimum in MIN_PROTOCOL["owner"].items():
        report_only = condition in REPORT_ONLY_CONDITIONS
        if condition == "short":
            selected = [t for t in test_trials
                        if role_for(t) == "owner" and t["condition"] == condition
                        and t["voiced_seconds"] < 1.2]
        else:
            selected = [t for t in test_trials
                        if role_for(t) == "owner" and t["condition"] == condition
                        and t["voiced_seconds"] >= minimum_voiced]
        selected_scores = [score(t) for t in selected]
        condition_trials = [t for t in test_trials if t["condition"] == condition]
        condition_impostor_scores = [score(t) for t in condition_trials
                                     if role_for(t) != "owner"]
        if not report_only:
            underpowered_cells[f"owner_{condition}"] = underpowered(len(selected), minimum)
            if underpowered_cells[f"owner_{condition}"]:
                reasons.append(f"owner_{condition} underpowered ({len(selected)}/{minimum})")
        condition_metrics[condition] = {
            "owner_count": len(selected),
            "owner_frr": float(np.mean(np.asarray(selected_scores) < threshold))
            if selected_scores else None,
            "impostor_count": len(condition_impostor_scores),
            "impostor_far": float(np.mean(np.asarray(condition_impostor_scores) >= threshold))
            if condition_impostor_scores else None,
            "minimum": minimum,
            "report_only": report_only,
        }
    speaker_metrics = {}
    other_speakers = sorted({t["speaker"] for t in other_trials})
    for speaker in other_speakers:
        selected = [t for t in other_trials if t["speaker"] == speaker]
        cell = f"other:{speaker}"
        underpowered_cells[cell] = underpowered(
            len(selected), MIN_PROTOCOL["other_per_speaker"]
        )
        if underpowered_cells[cell]:
            reasons.append(
                f"{cell} underpowered ({len(selected)}/{MIN_PROTOCOL['other_per_speaker']})"
            )
        speaker_metrics[speaker] = {
            "role": "other",
            "count": len(selected),
            "far": float(np.mean(np.asarray([score(t) for t in selected]) >= threshold))
            if selected else None,
            "minimum": MIN_PROTOCOL["other_per_speaker"],
        }
    for speaker in sorted({t["speaker"] for t in media_trials}):
        selected = [t for t in media_trials if t["speaker"] == speaker]
        speaker_metrics[speaker] = {
            "role": "media",
            "count": len(selected),
            "far": float(np.mean(np.asarray([score(t) for t in selected]) >= threshold))
            if selected else None,
            "minimum": None,
        }
    underpowered_cells["media"] = underpowered(len(media_trials), MIN_PROTOCOL["media"])
    if underpowered_cells["media"]:
        reasons.append(f"media underpowered ({len(media_trials)}/{MIN_PROTOCOL['media']})")
    condition_metrics["media"] = {
        "count": len(media_trials),
        "far": media_far if media_trials else None,
        "minimum": MIN_PROTOCOL["media"],
    }

    buckets = latency_buckets(stats["durations_s"], stats["latencies_ms"])
    latency_p95 = buckets["2-4"]["p95_ms"]
    underpowered_cells["latency_2_4"] = buckets["2-4"]["underpowered"]
    if underpowered_cells["latency_2_4"]:
        reasons.append(f"latency_2_4 underpowered ({buckets['2-4']['count']}/{MIN_PROTOCOL['latency_2_4']})")

    test_impostor = other_scores + media_scores
    test_eer, test_eer_threshold = eer_scores(owner_scores, test_impostor)
    frr_1pct, far_1pct = frr_at_far(owner_scores, test_impostor, 0.01)
    frr_2pct, far_2pct = frr_at_far(owner_scores, test_impostor, 0.02)
    resamples = criteria.get("bootstrap_resamples", 1000)
    ci_frr = bootstrap_frr_ci(owner_scores, threshold, resamples)
    ci_eer = bootstrap_eer_ci(owner_scores, test_impostor, resamples)
    verdict, failures = apply_criteria(
        owner_frr,
        mixed_frr,
        other_far,
        media_far,
        float(latency_p95) if latency_p95 is not None else float("nan"),
        stats["rss_delta_mb"],
        criteria,
        any(underpowered_cells.values()) or not other_trials or not media_trials,
        reasons
        + ([] if other_trials else ["household impostors missing"])
        + ([] if media_trials else ["public impostors missing"]),
    )
    return {
        "model": model.name,
        "dev_eer": dev_eer,
        "threshold": threshold,
        "test_eer": finite_or_none(test_eer),
        "test_eer_threshold": finite_or_none(test_eer_threshold),
        "frr_at_far_1pct": finite_or_none(frr_1pct),
        "observed_far_1pct": finite_or_none(far_1pct),
        "frr_at_far_2pct": finite_or_none(frr_2pct),
        "observed_far_2pct": finite_or_none(far_2pct),
        "owner_frr": finite_or_none(owner_frr),
        "mixed_frr": finite_or_none(mixed_frr),
        "other_far": finite_or_none(other_far),
        "media_far": finite_or_none(media_far),
        "short_owner_frr": finite_or_none(
            float(np.mean(np.asarray(short_scores) < threshold)) if short_scores else float("nan")
        ),
        "uncertainty_fraction": uncertainty_fraction(owner_scores + test_impostor, threshold,
                                                       criteria["uncertainty_delta"]),
        "bootstrap_ci_owner_frr": [finite_or_none(value) for value in ci_frr],
        "bootstrap_ci_test_eer": [finite_or_none(value) for value in ci_eer],
        "condition_metrics": condition_metrics,
        "trial_counts": {
            "owner_test_eligible": len(owner_scores),
            "owner_mixed": len(mixed_owner),
            "other1": sum(t["speaker"] == "other1" for t in other_trials),
            "other2": sum(t["speaker"] == "other2" for t in other_trials),
            "other_speakers": {
                speaker: sum(t["speaker"] == speaker for t in other_trials)
                for speaker in other_speakers
            },
            "media": len(media_trials),
            "short_owner": len(short_scores),
            "owner_nova_report_only": sum(
                role_for(t) == "owner" and t["condition"] == "nova" for t in test_trials
            ),
        },
        "speaker_metrics": speaker_metrics,
        "underpowered": underpowered_cells,
        "latency_buckets": buckets,
        "latency_p95_2_4_ms": latency_p95,
        "rss": {k: v for k, v in stats.items() if k not in ("latencies_ms", "durations_s")},
        "verdict": verdict,
        "reasons": reasons + failures,
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--data", type=Path)
    parser.add_argument("--manifest", type=Path)
    parser.add_argument("--results", type=Path, required=True)
    parser.add_argument("--criteria", type=Path, default=Path(__file__).with_name("criteria.json"))
    parser.add_argument("--from-recorder", type=Path)
    parser.add_argument("--enroll-seconds", type=float, default=20.0)
    parser.add_argument("--impostor-dir", type=Path)
    args = parser.parse_args()
    args.results.mkdir(parents=True, exist_ok=True)
    report_path = args.results / "report.md"

    try:
        criteria = json.loads(args.criteria.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        print(f"INCONCLUSIVE: unable to read criteria: {exc}")
        report_path.write_text(f"# Speaker-ID Spike Report\n\nINCONCLUSIVE: criteria error: {exc}\n",
                              encoding="utf-8")
        return 2
    try:
        if args.from_recorder:
            trials = build_recorder_trials(
                args.from_recorder,
                enroll_seconds=args.enroll_seconds,
                impostor_dir=args.impostor_dir,
            )
        else:
            if args.data is None:
                raise ValueError("--data or --from-recorder is required")
            manifest_path = args.manifest or (args.data / "manifest.csv")
            if not manifest_path.is_file():
                raise ValueError("recording manifest missing")
            trials = load_manifest(manifest_path, args.data)
        guard_dev_test_split(
            [t["path"] for t in trials if t["split"] == "enroll"],
            [t["path"] for t in trials if t["split"] == "dev"],
        )
        guard_dev_test_split(
            [t["path"] for t in trials if t["split"] in ("enroll", "dev")],
            [t["path"] for t in trials if t["split"] == "test"],
        )
    except (OSError, ValueError, csv.Error) as exc:
        if args.data is not None and args.from_recorder is None:
            if not args.data.exists() or not list(args.data.rglob("*.wav")):
                print("PENDING (needs owner recordings and manifest).")
                report_path.write_text(
                    "# Speaker-ID Spike Report\n\nPENDING (needs owner recordings and manifest)\n",
                    encoding="utf-8",
                )
                return 2
        print(f"INCONCLUSIVE: invalid recorder/manifest input: {exc}")
        report_path.write_text(
            f"# Speaker-ID Spike Report\n\nINCONCLUSIVE: invalid recorder/manifest input: {exc}\n",
            encoding="utf-8",
        )
        return 2
    if not trials:
        print("PENDING (needs owner recordings).")
        report_path.write_text(
            "# Speaker-ID Spike Report\n\nPENDING (needs owner recordings)\n", encoding="utf-8"
        )
        return 2
        report_path.write_text(
            "# Speaker-ID Spike Report\n\nPENDING (needs owner recordings)\n", encoding="utf-8"
        )
        return 2
    model_dir = Path(__file__).resolve().parent / "models"
    models = sorted(model_dir.glob("*.onnx"))
    if not models:
        print("INCONCLUSIVE: no candidate model downloaded.")
        report_path.write_text(
            "# Speaker-ID Spike Report\n\nINCONCLUSIVE: no model downloaded\n", encoding="utf-8"
        )
        return 2

    lines = ["# Speaker-ID Spike Report", ""]
    outcomes = []
    wavs = [trial["path"] for trial in trials]
    for model in models:
        try:
            embeddings, stats = load_embeddings(model, wavs, num_threads=1)
            result = evaluate_model(model, trials, embeddings, stats, criteria)
        except Exception as exc:
            reason = f"model evaluation failed: {exc}"
            print(f"{model.name}: INCONCLUSIVE ({reason})")
            result = {"model": model.name, "verdict": "INCONCLUSIVE", "reasons": [reason]}
            (args.results / f"{model.stem}.json").write_text(
                json.dumps(result, indent=2), encoding="utf-8"
            )
            lines += [f"## {model.name}", "- Verdict: **INCONCLUSIVE**", f"- Reason: {reason}", ""]
            outcomes.append("INCONCLUSIVE")
            continue
        (args.results / f"{model.stem}.json").write_text(
            json.dumps(result, indent=2), encoding="utf-8"
        )
        lines += [
            f"## {model.name}",
            f"- Verdict: **{result['verdict']}**",
            f"- Dev-selected threshold: {result['threshold']:.4f}",
            f"- Test EER: {format_metric(result['test_eer'])}",
            f"- Owner FRR: {format_metric(result['owner_frr'])}",
            f"- Mixed FRR: {format_metric(result['mixed_frr'])}",
            f"- Other FAR: {format_metric(result['other_far'])}",
            f"- Media FAR: {format_metric(result['media_far'])}",
            f"- Test condition metrics: {result['condition_metrics']}",
            f"- Reasons: {', '.join(result['reasons']) or 'none'}",
            "",
        ]
        print(f"{model.name}: {result['verdict']}")
        outcomes.append(result["verdict"])

    if "GO" in outcomes:
        overall = "GO"
        exit_code = 0
    elif outcomes and all(outcome == "NO-GO" for outcome in outcomes):
        overall = "NO-GO"
        exit_code = 1
    else:
        overall = "INCONCLUSIVE"
        exit_code = 2
    lines[2:2] = [f"Overall status: **{overall}**", ""]
    report_path.write_text("\n".join(lines), encoding="utf-8")
    print(f"Overall: {overall}")
    return exit_code


if __name__ == "__main__":
    raise SystemExit(main())
