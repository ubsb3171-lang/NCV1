# Replay floor harness

Generate real-Silero replay data and run the TypeScript capture-floor assertions:

```powershell
python scripts/replay/replay_floor.py --speech-dir D:\path\to\speech
pnpm exec vitest run src/lib/features/voice/services/__tests__/replayFloor.test.ts
```

If `--speech-dir` is omitted or has no WAV files, the script uses synthetic speech. It writes
`scripts/replay/replay_floor_fixture.json` with frame RMS values and Silero ONNX probabilities.

## SLR80 offline production-VAD replay (D1)

**WIP / INCOMPLETE:** the production replay has not been run. Although 599 source WAVs were
identified, 0 files have been processed; no output manifest or runtime measurements exist yet.
The runner and UI are implemented, and the Windows Tauri development app has launched with the
documented local voice-model setup. Full replay runtime verification is still pending.

In the Tauri development app, open **Settings → Phone → STT → Developer → Replay SLR80 through
production VAD**, choose the `scripts/spk-spike/data/audio` folder, and run the replay. The isolated
`/d1-vad-replay` page does not mount VoiceCall, open the microphone, invoke STT, or use Dev Recorder.
It writes a downloadable `slr80-runtime-vad-offline.json` manifest with one result for every input
WAV, including failures and files with no detected utterances.

The runner reuses the production `SileroVad`, `vadReset`, `vadProcess`, and Rust `moe-vad` model
path. It requires mono PCM16 at 48 kHz, converts signed PCM16 to normalized float32, then uses
`resamplePcm`'s deterministic area-average downsampling (three 48 kHz samples per 16 kHz output
sample). This is an offline source conversion; it is not the browser/device resampler or microphone
preprocessing used by live capture.

The replay resets the recurrent model before each WAV, disables the capture floor (`null`), preserves
the production segmentation thresholds, and batches at most 31 frames (15,872 samples) per Tauri
inference request. At EOF it appends 580 ms of zero PCM, zero-pads any final partial 512-sample
frame, drains and awaits pending inference, then finishes a still-open utterance. The output labels
these measurements as offline replay; they are not microphone-capture values and are not the
evaluator's RMS-threshold `voiced_ms`.
