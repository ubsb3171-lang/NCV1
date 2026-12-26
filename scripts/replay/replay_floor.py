import argparse
import json
import math
import random
from pathlib import Path

import numpy as np
import onnxruntime as ort
import soundfile as sf


MODEL = Path(__file__).resolve().parents[2] / "src-tauri" / "resources" / "vad" / "silero_vad.onnx"
SAMPLE_RATE = 16000
FRAME_SIZE = 512
LEVELS_DB = (-24, -32, -38, -44)
NOISE_DB = {"quiet": -66, "fan": -50}


def db_to_rms(db: float) -> float:
    return 10.0 ** (db / 20.0)


def rms_db(samples: np.ndarray) -> float:
    rms = float(np.sqrt(np.mean(np.square(samples), dtype=np.float64)))
    return 20 * math.log10(rms) if rms > 0 else -120.0


def find_speech_files(speech_dir: Path | None) -> list[Path]:
    if speech_dir is not None:
        files = sorted(speech_dir.rglob("*.wav"))
        if files:
            return files
    return sorted(Path.cwd().rglob("utt-*.wav"))[:20]


def make_synthetic_speech(seconds: float = 8.0) -> np.ndarray:
    rng = np.random.default_rng(1729)
    count = int(seconds * SAMPLE_RATE)
    speech = np.zeros(count, dtype=np.float32)
    for start in range(0, count, int(0.25 * SAMPLE_RATE)):
        length = min(int(rng.uniform(0.12, 0.22) * SAMPLE_RATE), count - start)
        t = np.arange(length, dtype=np.float64) / SAMPLE_RATE
        envelope = np.minimum(t * 20, 1) * np.minimum((length / SAMPLE_RATE - t) * 20, 1)
        carrier = (
            np.sin(2 * np.pi * 180 * t)
            + 0.35 * np.sin(2 * np.pi * 320 * t)
            + 0.15 * rng.normal(0, 1, length)
        )
        speech[start:start + length] = (carrier * envelope).astype(np.float32)
    peak = float(np.max(np.abs(speech)))
    if peak > 0:
        speech *= 0.9 / peak
    return speech


def resample_to_16k(samples: np.ndarray, rate: int) -> np.ndarray:
    if rate == SAMPLE_RATE:
        return np.asarray(samples, dtype=np.float32)
    import scipy.signal
    return scipy.signal.resample_poly(samples, SAMPLE_RATE, rate).astype(np.float32)


def scale_to_db(samples: np.ndarray, db: float) -> np.ndarray:
    scaled = np.asarray(samples, dtype=np.float32)
    peak = float(np.max(np.abs(scaled)))
    if peak > 0:
        scaled = scaled / peak
    return scaled * db_to_rms(db)


def noise_signal(kind: str, length: int) -> np.ndarray:
    rng = np.random.default_rng(1729 if kind == "quiet" else 731)
    noise = rng.normal(0, 1, length).astype(np.float32)
    if kind == "fan":
        alpha = 0.985
        for index in range(1, length):
            noise[index] = alpha * noise[index - 1] + 0.15 * noise[index]
    noise /= max(float(np.sqrt(np.mean(np.square(noise)))), 1e-6)
    return noise * db_to_rms(NOISE_DB[kind])


def silero_probabilities(audio: np.ndarray) -> list[float]:
    if not MODEL.is_file():
        raise FileNotFoundError(f"Silero model missing: {MODEL}")
    session = ort.InferenceSession(str(MODEL), providers=["CPUExecutionProvider"])
    inputs = session.get_inputs()
    state_h = np.zeros((2, 1, 128), dtype=np.float32)
    probabilities = []
    for start in range(0, len(audio) - FRAME_SIZE + 1, FRAME_SIZE):
        frame = np.asarray(audio[start:start + FRAME_SIZE], dtype=np.float32)[None, :]
        feed = {}
        for item in inputs:
            name = item.name.lower()
            if name == "input":
                feed[item.name] = frame
            elif name == "sr":
                feed[item.name] = np.asarray([SAMPLE_RATE], dtype=np.int64)
            elif name in ("h", "h_in", "state_h"):
                feed[item.name] = state_h
            elif "state" in name:
                feed[item.name] = state_h
        outputs = session.run(None, feed)
        value = float(np.asarray(outputs[0]).reshape(-1)[0])
        probabilities.append(value)
        if len(outputs) >= 2:
            state_h = np.asarray(outputs[1], dtype=np.float32)
    return probabilities


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--speech-dir", type=Path)
    parser.add_argument("--fixture", type=Path, default=Path(__file__).with_name("replay_floor_fixture.json"))
    args = parser.parse_args()

    speeches = find_speech_files(args.speech_dir)
    if speeches:
        pieces = []
        for wav in speeches:
            try:
                samples, rate = sf.read(wav, dtype="float32")
                if samples.ndim > 1:
                    samples = np.mean(samples, axis=1)
                pieces.append(resample_to_16k(samples, rate))
            except (OSError, ValueError):
                continue
        speech = np.concatenate(pieces) if pieces else make_synthetic_speech()
    else:
        speech = make_synthetic_speech()

    fixture = {"frame_ms": 32, "events": []}
    for speech_db in LEVELS_DB:
        scaled_speech = scale_to_db(speech, speech_db)
        for noise_name, noise_db in NOISE_DB.items():
            length = len(scaled_speech)
            noise = noise_signal(noise_name, length)
            mixed = scaled_speech + noise
            probabilities = silero_probabilities(mixed)
            frames = []
            for index, probability in enumerate(probabilities):
                start = index * FRAME_SIZE
                frame = mixed[start:start + FRAME_SIZE]
                speech_rms = rms_db(scaled_speech[start:start + FRAME_SIZE])
                frames.append({
                    "rmsDb": round(rms_db(frame), 3),
                    "sileroProbability": round(probability, 6),
                    "speechFrame": speech_rms >= -60.0,
                })
            fixture["events"].append({
                "speechDb": speech_db,
                "noiseDb": noise_db,
                "noiseName": noise_name,
                "frames": frames,
            })

    args.fixture.parent.mkdir(parents=True, exist_ok=True)
    args.fixture.write_text(json.dumps(fixture, indent=2), encoding="utf-8")
    print(f"Wrote {args.fixture}")
    print(f"Speech sources: {len(speeches)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
