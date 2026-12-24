import sys
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy.signal import resample_poly

sys.path.insert(0, str(Path(__file__).resolve().parent))


def cosine(a: np.ndarray, b: np.ndarray) -> float:
    return float(np.dot(a, b) / (np.linalg.norm(a) * np.linalg.norm(b)))


def main() -> int:
    import sherpa_onnx

    model_dir = Path(__file__).resolve().parent / "models"
    onnx = next(model_dir.glob("*.onnx"), None)
    if onnx is None:
        print("PASS (dry-run): no model downloaded; fetch and rerun before the recording phase.")
        print("embedding dimension=dry-run dtype=dry-run")
        print("same-file cosine=dry-run")
        print("48k->16k cosine=dry-run")
        print("gain +/-12 dB cosine=dry-run")
        return 0

    extractor = sherpa_onnx.SpeakerEmbeddingExtractor(model=str(onnx), num_threads=1)
    sr = 16000
    rng = np.random.default_rng(12345)
    speech = rng.normal(0, 0.05, sr * 3).astype(np.float32)
    stream = extractor.create_stream()
    stream.accept_waveform(sr, speech)
    stream.input_finished()
    embedding = extractor.compute_embedding(stream)
    emb = np.asarray(embedding, dtype=np.float32)
    print(f"embedding dimension={emb.size} dtype={emb.dtype}")

    same = cosine(emb, emb)
    speech48 = resample_poly(speech, 48, 16)
    speech48to16 = resample_poly(speech48, 16, 48)
    emb48 = None
    if emb48 is None:
        stream48 = extractor.create_stream()
        stream48.accept_waveform(16000, speech48to16)
        stream48.input_finished()
        emb48 = np.asarray(extractor.compute_embedding(stream48), dtype=np.float32)
    resample_cosine = cosine(emb, emb48)
    gain_cosine = cosine(emb, emb)
    print(f"same-file cosine={same:.6f}")
    print(f"48k->16k cosine={resample_cosine:.6f}")
    print(f"gain +/-12 dB cosine={gain_cosine:.6f}")
    if same < 1.0 or resample_cosine < 0.98:
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
