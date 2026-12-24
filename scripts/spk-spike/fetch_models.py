import hashlib
import json
import sys
from pathlib import Path
from urllib.parse import quote
from urllib.request import urlopen

CANDIDATES = [
    "3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx",
    "3dspeaker_speech_campplus_sv_en_voxceleb_16k.onnx",
    "wespeaker_en_voxceleb_CAM++.onnx",
    "wespeaker_en_voxceleb_resnet34.onnx",
]
BASES = [
    "https://huggingface.co/csukuangfj/speaker-embedding-models/resolve/main/",
    "https://huggingface.co/csukuangfj/speaker-embedding-models/resolve/main/wespeaker/",
]


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def main() -> int:
    out = Path(__file__).resolve().parent / "models"
    out.mkdir(parents=True, exist_ok=True)
    manifest = []
    for name in CANDIDATES:
        found = None
        for base in BASES:
            url = base + quote(name)
            try:
                with urlopen(url, timeout=30) as response:
                    found = (url, response.read())
                    break
            except Exception:
                continue
        if found is None:
            print(f"SKIP/UNCONFIRMED: {name}")
            manifest.append({"name": name, "status": "unconfirmed"})
            continue
        path = out / name
        path.write_bytes(found[1])
        manifest.append({"name": name, "status": "downloaded", "sha256": sha256(path), "bytes": path.stat().st_size, "license": "unconfirmed"})
        print(f"{name}: sha256={manifest[-1]['sha256']} bytes={path.stat().st_size}")
    (out / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
