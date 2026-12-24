import argparse
import json
import os
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable

import psutil
import numpy as np
import soundfile as sf

MIN_PROTOCOL = {
    "owner": {"mixed": 40, "burmese": 40, "english": 40, "short": 30, "6ft": 30, "nova": 30, "tv": 30},
    "other": 40,
    "media": 30,
}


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


def bootstrap_ci(values: Iterable[float], resamples: int = 1000, seed: int = 1729) -> tuple[float, float]:
    values = np.asarray(list(values), dtype=np.float64)
    if values.size == 0:
        return float("nan"), float("nan")
    rng = np.random.default_rng(seed)
    estimates = np.asarray([
        np.mean(rng.choice(values, size=len(values), replace=True))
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


def uncertainty_fraction(scores: Iterable[float], threshold: float, delta: float = 0.05) -> float:
    scores = np.asarray(list(scores), dtype=np.float64)
    if scores.size == 0:
        return 0.0
    return float(np.mean(np.abs(scores - threshold) <= delta))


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
            "underpowered": underpowered(len(values), 30),
            "mean_ms": float(np.mean(values)) if values else None,
            "p50_ms": float(np.percentile(values, 50)) if values else None,
            "p95_ms": float(np.percentile(values, 95)) if values else None,
        }
    return report


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--results", type=Path, required=True)
    parser.add_argument("--criteria", type=Path, default=Path(__file__).with_name("criteria.json"))
    args = parser.parse_args()
    args.results.mkdir(parents=True, exist_ok=True)
    criteria = json.loads(args.criteria.read_text(encoding="utf-8"))
    dev_files = list((args.data / "dev").rglob("*.wav")) if (args.data / "dev").exists() else []
    test_files = list((args.data / "test").rglob("*.wav")) if (args.data / "test").exists() else list(args.data.rglob("*.wav"))
    try:
        guard_dev_test_split(dev_files, test_files)
    except ValueError as exc:
        print(f"INCONCLUSIVE: {exc}")
        (args.results / "report.md").write_text(
            "# Speaker-ID Spike Report\n\nINCONCLUSIVE: dev/test split leakage\n", encoding="utf-8")
        return 2
    wavs = dev_files + test_files
    if not wavs:
        print("INCONCLUSIVE: no recordings found.")
        (args.results / "report.md").write_text(
            "# Speaker-ID Spike Report\n\nPENDING (needs owner recordings)\n", encoding="utf-8")
        return 2
    model_dir = Path(__file__).resolve().parent / "models"
    models = sorted(model_dir.glob("*.onnx"))
    if not models:
        print("INCONCLUSIVE: no candidate model downloaded.")
        (args.results / "report.md").write_text(
            "# Speaker-ID Spike Report\n\nINCONCLUSIVE: no model downloaded\n", encoding="utf-8")
        return 2
    report_lines = ["# Speaker-ID Spike Report", "", "PENDING (needs owner recordings)"]
    overall = "INCONCLUSIVE"
    for model in models:
        try:
            embeddings, stats = load_embeddings(model, wavs, num_threads=1)
        except Exception as exc:
            print(f"{model.name}: INCONCLUSIVE ({exc})")
            continue
        path_map = dict(zip(wavs, embeddings))
        def split_name(path: Path) -> str:
            parts = [p.lower() for p in path.parts]
            return next((p for p in ("owner", "other1", "other2", "media") if p in parts), "unknown")
        dev_owner = [path_map[p] for p in dev_files if split_name(p) == "owner"]
        test_owner = [path_map[p] for p in test_files if split_name(p) == "owner"]
        test_impostor = [path_map[p] for p in test_files if split_name(p) in ("other1", "other2", "media")]
        if not dev_owner or not test_owner or not test_impostor:
            print(f"{model.name}: INCONCLUSIVE (missing owner/other/media test cells)")
            continue
        centroid = np.mean(np.asarray(dev_owner), axis=0)
        centroid /= np.linalg.norm(centroid) or 1.0
        genuine = [cosine(centroid, e) for e in test_owner]
        impostor = [cosine(centroid, e) for e in test_impostor]
        eer, threshold = eer_scores(genuine, impostor)
        frr1, far1 = frr_at_far(genuine, impostor, 0.01)
        frr2, far2 = frr_at_far(genuine, impostor, 0.02)
        other_scores = [cosine(centroid, path_map[p]) for p in test_files if split_name(p) in ("other1", "other2")]
        media_scores = [cosine(centroid, path_map[p]) for p in test_files if split_name(p) == "media"]
        other_far = float(np.mean(np.asarray(other_scores) >= threshold)) if other_scores else float("nan")
        media_far = float(np.mean(np.asarray(media_scores) >= threshold)) if media_scores else float("nan")
        owner_frr = float(np.mean(np.asarray(genuine) < threshold))
        mixed_owner = [cosine(centroid, path_map[p]) for p in test_files
                       if split_name(p) == "owner" and "mixed" in str(p).lower()]
        mixed_frr = float(np.mean(np.asarray(mixed_owner) < threshold)) if mixed_owner else owner_frr
        ci = bootstrap_ci(owner_frr if False else genuine, 1000, 1729)
        uncertainty = uncertainty_fraction(genuine + impostor, threshold, criteria["uncertainty_delta"])
        short_owner = [cosine(centroid, path_map[p]) for p in test_files
                       if split_name(p) == "owner" and "short" in str(p).lower()]
        short_unknown = float(np.mean(np.abs(np.asarray(short_owner) - threshold) <= criteria["uncertainty_delta"])) if short_owner else 0.0
        cell_counts = {"owner_test": len(test_owner), "other_test": len(other_scores), "media_test": len(media_scores),
                       "mixed": len(mixed_owner), "short": len(short_owner)}
        underpowered_cells = {k: underpowered(v, 40 if k in ("owner_test", "other_test", "media_test", "mixed") else 30)
                              for k, v in cell_counts.items()}
        inconclusive = any(underpowered_cells.values())
        reasons = [f"{k} underpowered ({cell_counts[k]} trials)" for k, bad in underpowered_cells.items() if bad]
        verdict, failures = apply_criteria(owner_frr, mixed_frr, other_far, media_far,
                                           float(np.percentile(stats["latencies_ms"], 95)),
                                           stats["rss_delta_mb"], criteria, inconclusive, reasons)
        model_result = {
            "model": model.name,
            "eer": eer,
            "threshold": threshold,
            "frr_at_far_1pct": frr1,
            "observed_far_1pct": far1,
            "frr_at_far_2pct": frr2,
            "observed_far_2pct": far2,
            "owner_frr": owner_frr,
            "mixed_frr": mixed_frr,
            "other_far": other_far,
            "media_far": media_far,
            "uncertainty_fraction": uncertainty,
            "short_unknown_rate": short_unknown,
            "bootstrap_ci_owner_scores": ci,
            "trial_counts": cell_counts,
            "underpowered": underpowered_cells,
            "latency_buckets": latency_buckets(stats["durations_s"], stats["latencies_ms"]),
            "rss": {k: v for k, v in stats.items() if k not in ("latencies_ms", "durations_s")},
            "verdict": verdict,
            "reasons": reasons + failures,
        }
        (args.results / f"{model.stem}.json").write_text(json.dumps(model_result, indent=2), encoding="utf-8")
        report_lines += [f"## {model.name}", f"- Verdict: **{verdict}**", f"- EER: {eer:.4f}", f"- Owner FRR: {owner_frr:.4f}",
                         f"- Mixed FRR: {mixed_frr:.4f}", f"- Other FAR: {other_far:.4f}", f"- Media FAR: {media_far:.4f}",
                         f"- Trial counts: {cell_counts}", f"- Reasons: {', '.join(model_result['reasons']) or 'none'}"]
        try:
            import matplotlib
            matplotlib.use("Agg")
            import matplotlib.pyplot as plt
            fig, ax = plt.subplots()
            ax.hist(genuine, bins=20, alpha=0.7, label="owner")
            ax.hist(impostor, bins=20, alpha=0.7, label="impostor")
            ax.axvline(threshold, color="red", linestyle="--")
            ax.legend()
            fig.savefig(args.results / f"{model.stem}-scores.png")
            plt.close(fig)
        except Exception as exc:
            print(f"Histogram skipped: {exc}")
        print(f"{model.name}: {verdict}")
    (args.results / "report.md").write_text("\n".join(report_lines), encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
