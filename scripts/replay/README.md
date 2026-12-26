# Replay floor harness

Generate the real-Silero capture-floor fixture and run the TypeScript replay assertions:

```powershell
python scripts/replay/replay_floor.py --speech-dir D:\path\to\speech
pnpm exec vitest run src/lib/features/voice/services/__tests__/replayFloor.test.ts
```

The script falls back to synthetic speech when `--speech-dir` is omitted or contains no WAV files.
It writes `scripts/replay/replay_floor_fixture.json` with 16 kHz frame RMS values and real Silero
ONNX probabilities.
