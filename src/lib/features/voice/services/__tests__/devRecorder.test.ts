import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DevRecorder, DEV_RECORDER_STORAGE_KEY } from '../devRecorder';
import {
  setDevRecorderEnabled,
  setDevRecorderLanguage,
  setDevRecorderTag,
} from '../../stores/devRecorderSettings.svelte';

describe('DevRecorder', () => {
  beforeEach(() => {
    localStorage.clear();
    setDevRecorderEnabled(false);
    setDevRecorderTag('Unknown');
    setDevRecorderLanguage('n-a');
  });

  it('does not invoke while disabled', async () => {
    const invoke = vi.fn();
    const recorder = new DevRecorder(invoke, true);
    recorder.setEnabled(false);
    await expect(
      recorder.saveUtterance(new Float32Array(512), {
        timestamp: '2026-12-24T00:00:00Z',
        durationMs: 32,
        levels: {},
        effectiveFloorDb: -50,
        noiseDb: -62,
        phaseAtUtterance: 'listening',
        route: 'processed',
        ttsSpeakingAtStart: false,
        ttsOverlap: false,
        peakDb: -45,
        rmsDb: -54,
        voicedMs: 32,
        sttText: null,
        sttEmpty: false,
        agcEnabled: true,
        echoCancellation: true,
        noiseSuppression: true,
        micDeviceId: 'mic-1',
      }),
    ).resolves.toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('uses settings changed after the recorder was constructed', async () => {
    const invoke = vi.fn().mockResolvedValue('ok');
    const recorder = new DevRecorder(invoke, true);

    setDevRecorderEnabled(true);
    setDevRecorderTag('Owner');
    setDevRecorderLanguage('Burmese');
    await recorder.saveUtterance(new Float32Array(512), {
      timestamp: '2026-12-24T00:00:00Z',
      durationMs: 32,
      levels: {},
      effectiveFloorDb: -50,
      noiseDb: -62,
      phaseAtUtterance: 'listening',
      route: 'processed',
      ttsSpeakingAtStart: false,
      ttsOverlap: false,
      peakDb: -45,
      rmsDb: -54,
      voicedMs: 32,
      sttText: null,
      sttEmpty: false,
      agcEnabled: true,
      echoCancellation: true,
      noiseSuppression: true,
      micDeviceId: 'mic-1',
    });

    expect(invoke).toHaveBeenCalledOnce();
    const metadata = JSON.parse(
      decodeURIComponent(invoke.mock.calls[0][2].headers['x-dev-rec-metadata']),
    );
    expect(metadata).toMatchObject({ tag: 'Owner', language: 'Burmese' });
  });

  it('saves exactly once with metadata and no transcript', async () => {
    const invoke = vi.fn().mockResolvedValue('ok');
    const recorder = new DevRecorder(invoke, true);
    recorder.setEnabled(true);
    recorder.setTag('Other person');
    recorder.setLanguage('Mixed');
    await recorder.saveUtterance(new Float32Array(512), {
      timestamp: '2026-12-24T00:00:00Z',
      durationMs: 32,
      levels: { voicedMs: 32 },
      effectiveFloorDb: -48,
      noiseDb: -60,
      phaseAtUtterance: 'listening',
      route: 'processed',
      ttsSpeakingAtStart: false,
      ttsOverlap: false,
      peakDb: -45,
      rmsDb: -54,
      voicedMs: 32,
      sttText: null,
      sttEmpty: false,
      agcEnabled: true,
      echoCancellation: true,
      noiseSuppression: true,
      micDeviceId: 'mic-1',
    });
    expect(invoke).toHaveBeenCalledTimes(1);
    const [, bytes, options] = invoke.mock.calls[0];
    expect(bytes).toBeInstanceOf(Uint8Array);
    const json = options.headers['x-dev-rec-metadata'];
    expect(json).not.toContain('transcript');
    expect(JSON.parse(decodeURIComponent(json))).toMatchObject({
      tag: 'Other person',
      language: 'Mixed',
      micDeviceId: 'mic-1',
      kind: 'utterance',
      route: 'processed',
      phaseAtUtterance: 'listening',
      sttText: null,
    });
  });

  it('keeps recording after the first two WAV write failures and stops after the third', async () => {
    const invoke = vi.fn().mockRejectedValue(new Error('disk full'));
    const recorder = new DevRecorder(invoke, true);
    recorder.setEnabled(true);
    const metadata = {
      timestamp: 'now',
      durationMs: 32,
      levels: {},
      effectiveFloorDb: -50,
      noiseDb: -60,
      phaseAtUtterance: 'listening',
      route: 'processed' as const,
      ttsSpeakingAtStart: false,
      ttsOverlap: false,
      peakDb: -45,
      rmsDb: -54,
      voicedMs: 32,
      sttText: null,
      sttEmpty: false,
      agcEnabled: true,
      echoCancellation: true,
      noiseSuppression: true,
      micDeviceId: '',
    };
    for (let failure = 0; failure < 2; failure += 1) {
      await expect(recorder.saveUtterance(new Float32Array(512), metadata)).resolves.toBeNull();
      expect(recorder.enabled).toBe(true);
    }
    await expect(recorder.saveUtterance(new Float32Array(512), metadata)).resolves.toBeNull();
    expect(recorder.enabled).toBe(false);
    expect(localStorage.getItem(DEV_RECORDER_STORAGE_KEY)).toBe('false');
  });

  it('does not disable recording when saving the call timeline fails', async () => {
    const invoke = vi.fn().mockRejectedValue(new Error('disk full'));
    const recorder = new DevRecorder(invoke, true);
    recorder.setEnabled(true);
    await recorder.endCall({});
    expect(recorder.enabled).toBe(true);
    expect(recorder.notice).toContain('Call timeline could not be saved: disk full');
  });

  it('defaults disabled', () => {
    const recorder = new DevRecorder(vi.fn(), false);
    expect(recorder.enabled).toBe(false);
  });

  it('sends a 10-minute call timeline in the body, not the capped metadata header', async () => {
    const invoke = vi.fn().mockResolvedValue('ok');
    const recorder = new DevRecorder(invoke, true);
    recorder.setEnabled(true);
    for (let second = 0; second < 600; second += 1) {
      recorder.recordTimelineSample(
        -50 + (second % 3),
        -60,
        -55,
        second % 2 === 0,
        (second + 1) * 1000,
      );
    }
    await recorder.endCall({ test: true });
    const [, body, options] = invoke.mock.calls[0];
    expect(ArrayBuffer.isView(body)).toBe(true);
    const metadata = JSON.parse(new TextDecoder().decode(body));
    expect(metadata.timeline).toHaveLength(600);
    expect(metadata.timeline[0].gateOpenFraction).toBeGreaterThanOrEqual(0);
    expect(options.headers['x-dev-rec-kind']).toBe('call');
    expect(options.headers['x-dev-rec-stem']).toMatch(/^[a-zA-Z0-9_-]+$/);
    expect(JSON.stringify(options.headers).length).toBeLessThan(8 * 1024);
  });

  it('flushes privacy-safe call events periodically and at call end', async () => {
    vi.useFakeTimers();
    const invoke = vi.fn().mockResolvedValue('ok');
    const recorder = new DevRecorder(invoke, true);
    recorder.setEnabled(true);
    recorder.beginCall();
    recorder.recordEvent('tts.segment_start', { index: 0, chars: 12 });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(invoke).toHaveBeenCalledOnce();
    const [, eventBody, eventOptions] = invoke.mock.calls[0];
    expect(eventOptions.headers['x-dev-rec-kind']).toBe('events');
    const savedEvents = new TextDecoder()
      .decode(eventBody)
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(savedEvents).toContainEqual(
      expect.objectContaining({ name: 'tts.segment_start', index: 0, chars: 12 }),
    );
    expect(new TextDecoder().decode(eventBody)).not.toContain('transcript');
    await recorder.endCall({});
    expect(
      invoke.mock.calls.some(([, , options]) => options.headers['x-dev-rec-kind'] === 'call'),
    ).toBe(true);
    vi.useRealTimers();
  });

  it('does not emit or send events while the recorder is off', async () => {
    const invoke = vi.fn().mockResolvedValue('ok');
    const recorder = new DevRecorder(invoke, true);
    recorder.beginCall();
    recorder.recordEvent('phase', { from: 'listening', to: 'thinking' });
    await recorder.endCall({});
    expect(invoke).not.toHaveBeenCalled();
  });

  it('percent-encodes metadata and rejects no transcript fields', async () => {
    const invoke = vi.fn().mockResolvedValue('ok');
    const recorder = new DevRecorder(invoke, true);
    recorder.setEnabled(true);
    await recorder.saveUtterance(new Float32Array([0.1]), {
      utteranceId: 'utt-1',
      timestamp: 'now',
      durationMs: 32,
      levels: {},
      effectiveFloorDb: -50,
      noiseDb: -60,
      phaseAtUtterance: 'listening',
      route: 'processed',
      ttsSpeakingAtStart: false,
      ttsOverlap: false,
      peakDb: -45,
      rmsDb: -54,
      voicedMs: 32,
      sttText: null,
      sttEmpty: false,
      agcEnabled: true,
      echoCancellation: true,
      noiseSuppression: true,
      micDeviceId: 'mic',
      speakerLabel: 'Other',
      speakerId: 'other-1',
      ownerSimilarity: 0.2,
      bestOtherSimilarity: 0.9,
      unknownReason: null,
      speakerLatencyMs: 3,
      speakerReliable: false,
    });
    const header = invoke.mock.calls[0][2].headers['x-dev-rec-metadata'];
    expect(header).not.toContain('"transcript"');
    expect(JSON.parse(decodeURIComponent(header))).toMatchObject({
      utteranceId: 'utt-1',
      micDeviceId: 'mic',
      speakerLabel: 'Other',
      speakerId: 'other-1',
      ownerSimilarity: 0.2,
      bestOtherSimilarity: 0.9,
      unknownReason: null,
      speakerLatencyMs: 3,
      speakerReliable: false,
    });
  });

  it('is inert outside Tauri even if localStorage says enabled', async () => {
    localStorage.setItem(DEV_RECORDER_STORAGE_KEY, 'true');
    const invoke = vi.fn();
    const recorder = new DevRecorder(invoke, false);
    recorder.setEnabled(true);
    await recorder.saveUtterance(new Float32Array([0.1]), {
      timestamp: 'now',
      durationMs: 32,
      levels: {},
      effectiveFloorDb: -50,
      noiseDb: -60,
      phaseAtUtterance: 'listening',
      route: 'processed',
      ttsSpeakingAtStart: false,
      ttsOverlap: false,
      peakDb: -45,
      rmsDb: -54,
      voicedMs: 32,
      sttText: null,
      sttEmpty: false,
      agcEnabled: true,
      echoCancellation: true,
      noiseSuppression: true,
      micDeviceId: '',
    });
    expect(invoke).not.toHaveBeenCalled();
  });
});
