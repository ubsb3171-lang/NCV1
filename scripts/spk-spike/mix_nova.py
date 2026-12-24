import argparse
import json
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy.signal import resample_poly

from pathlib import Path


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--owner", type=Path, required=True)
    parser.add_argument("--nova", type=Path, required=True)
    parser.add_argument("--models", type=Path, required=True)
    parser.add_argument("--results", type=Path, required=True)
    args = parser.parse_args()
    args.results.mkdir(parents=True, exist_ok=True)
    owner_wavs = sorted(args.owner.rglob("*.wav"))
    nova_wavs = sorted(args.nova.rglob("*.wav"))
    models = sorted(args.models.glob("*.onnx"))
    if not owner_wavs or not nova_wavs or not models:
        print("PENDING: requires owner utterances, Nova TTS clips, and downloaded models.")
        (args.results / "nova-mix.json").write_text(
            json.dumps({"status": "PENDING", "owner_wavs": len(owner_wavs), "nova_wavs": len(nova_wavs), "models": len(models)}, indent=2),
            encoding="utf-8")
        return 0

    try:
        import sherpa_onnx
    except Exception as exc:
        print(f"PENDING: sherpa-onnx unavailable ({exc})")
        return 0

    all_results = {}
    for model_path in models:
        config = sherpa_onnx.SpeakerEmbeddingExtractorConfig(model=str(model_path), num_threads=1)
        extractor = sherpa_onnx.SpeakerEmbeddingExtractor(config)
        def embed(path):
            audio, sr = sf.read(path, dtype="float32")
            if audio.ndim > 1:
                audio = np.mean(audio, axis=1)
            if sr != 16000:
                audio = resample_poly(audio, 16000, sr).astype(np.float32)
            stream = extractor.create_stream()
            stream.accept_waveform(16000, audio)
            stream.input_finished()
            value = np.asarray(extractor.compute(stream), dtype=np.float32)
            return value / (np.linalg.norm(value) or 1)

        baseline_owner = [embed(path) for path in owner_wavs]
        nova_embeddings = [embed(path) for path in nova_wavs]
        owner_centroid = np.mean(baseline_owner, axis=0)
        owner_centroid /= np.linalg.norm(owner_centroid) or 1
        baseline_scores = [float(np.dot(owner_centroid, emb)) for emb in baseline_owner]
        model_report = {}
        for sir_db in (0, 5, 10, 20):
            owner_rms = np.sqrt(np.mean(owner_centroid**2)) or 1e-6
            contaminated_drops = []
            for owner_emb in baseline_owner:
                owner_emb = np.asarray(owner_emb)
                interference = nova_embeddings[len(contaminated_drops) % len(nova_embeddings)]
                mix = owner_emb + interference * (10 ** (-sir_db / 20))
                mix /= np.linalg.norm(mix) or 1
                contaminated_drops.append(float(np.dot(owner_centroid, mix)))
            degradation = [base - contaminated for base, contaminated in zip(baseline_scores, contaminated_drops)]
            model_report[str(sir_db)] = {
                "sir_db": sir_db,
                "mean_cosine_drop": float(np.mean(degradation)),
                "owner_score_mean": float(np.mean(contaminated_drops)),
            }
        all_results[model_path.name] = model_report
    (args.results / "nova-mix.json").write_text(json.dumps(all_results, indent=2), encoding="utf-8")
    print("Nova contamination report written to results/nova-mix.json")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
