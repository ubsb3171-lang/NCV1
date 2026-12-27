Place Model A (`3dspeaker_speech_campplus_sv_zh-cn_16k-common.onnx`) here before building a release installer:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/copy-speaker-model.ps1 -Bundle
```

Model `.onnx` binaries are gitignored. This tracked `README.txt` keeps `resources/models/spk/*` non-empty on fresh checkouts so `tauri dev` and `cargo test` succeed.
