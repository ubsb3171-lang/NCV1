# Replay floor harness

Generate real-Silero replay data and run the TypeScript capture-floor assertions:

```powershell
python scripts/replay/replay_floor.py --speech-dir D:\path\to\speech
pnpm exec vitest run src/lib/features/voice/services/__tests__/replayFloor.test.ts
```

If `--speech-dir` is omitted or has no WAV files, the script uses synthetic speech. It writes
`scripts/replay/replay_floor_fixture.json` with frame RMS values and Silero ONNX probabilities.
