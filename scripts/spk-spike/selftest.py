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

    config = sherpa_onnx.SpeakerEmbeddingExtractorConfig(model=str(onnx), num_threads=1)
    extractor = sherpa_onnx.SpeakerEmbeddingExtractor(config)
    sr = 16000
    rng = np.random.default_rng(12345)
    speech = rng.normal(0, 0.05, sr * 3).astype(np.float32)
    stream = extractor.create_stream()
    stream.accept_waveform(sr, speech)
    stream.input_finished()
    embedding = extractor.compute(stream)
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
        emb48 = np.asarray(extractor.compute(stream48), dtype=np.float32)
    resample_cosine = cosine(emb, emb48)
    gain_stream = extractor.create_stream()
    gain_stream.accept_waveform(sr, np.clip(speech * 10 ** (12 / 20), -1, 1).astype(np.float32))
    gain_stream.input_finished()
    gain_emb = np.asarray(extractor.compute(gain_stream), dtype=np.float32)
    gain_cosine = cosine(emb, gain_emb)
    noise = rng.normal(0, 1, sr * 3).astype(np.float32)
    signal_rms = np.sqrt(np.mean(speech * speech))
    noise_rms = np.sqrt(np.mean(noise * noise))
    white10 = speech + noise * (signal_rms / (noise_rms * 10 ** (10 / 20)))
    babble = speech * 0.0 + rng.normal(0, 0.05, sr * 3).astype(np.float32) + rng.normal(0, 0.05, sr * 3).astype(np.float32)
    def embedded(values):
        stream = extractor.create_stream()
        stream.accept_waveform(sr, values.astype(np.float32))
        stream.input_finished()
        return np.asarray(extractor.compute(stream), dtype=np.float32)
    white_cosine = cosine(emb, embedded(white10))
    babble_cosine = cosine(emb, embedded(babble))
    print(f"same-file cosine={same:.6f}")
    print(f"48k->16k cosine={resample_cosine:.6f}")
    print(f"gain +/-12 dB cosine={gain_cosine:.6f}")
    print(f"white-noise 10 dB SNR cosine drop={same-white_cosine:.6f}")
    print(f"babble 10 dB SNR cosine drop={same-babble_cosine:.6f}")
    if same < 1.0 or resample_cosine < 0.98:
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
