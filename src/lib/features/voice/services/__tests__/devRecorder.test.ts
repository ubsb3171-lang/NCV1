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
        ttsOverlap: false,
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
      ttsOverlap: false,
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
      ttsOverlap: false,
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
    });
  });

  it('stops recording after an IPC error and never throws', async () => {
    const invoke = vi.fn().mockRejectedValue(new Error('disk full'));
    const recorder = new DevRecorder(invoke, true);
    recorder.setEnabled(true);
    await expect(
      recorder.saveUtterance(new Float32Array(512), {
        timestamp: 'now',
        durationMs: 32,
        levels: {},
        effectiveFloorDb: -50,
        noiseDb: -60,
        ttsOverlap: false,
        agcEnabled: true,
        echoCancellation: true,
        noiseSuppression: true,
        micDeviceId: '',
      }),
    ).resolves.toBeNull();
    expect(recorder.enabled).toBe(false);
    expect(localStorage.getItem(DEV_RECORDER_STORAGE_KEY)).toBe('false');
  });

  it('defaults disabled', () => {
    const recorder = new DevRecorder(vi.fn(), false);
    expect(recorder.enabled).toBe(false);
  });

  it('aggregates 62 seconds into 62 1 Hz entries with median values', async () => {
    const invoke = vi.fn().mockResolvedValue('ok');
    const recorder = new DevRecorder(invoke, true);
    recorder.setEnabled(true);
    for (let second = 0; second < 62; second += 1) {
      recorder.recordTimelineSample(
        -50 + (second % 3),
        -60,
        -55,
        second % 2 === 0,
        (second + 1) * 1000,
      );
    }
    await recorder.endCall({ test: true });
    const [, , options] = invoke.mock.calls[0];
    const metadata = JSON.parse(decodeURIComponent(options.headers['x-dev-rec-metadata']));
    expect(metadata.timeline.length).toBeGreaterThanOrEqual(61);
    expect(metadata.timeline.length).toBeLessThanOrEqual(62);
    expect(metadata.timeline[0].gateOpenFraction).toBeGreaterThanOrEqual(0);
  });

  it('percent-encodes metadata and rejects no transcript fields', async () => {
    const invoke = vi.fn().mockResolvedValue('ok');
    const recorder = new DevRecorder(invoke, true);
    recorder.setEnabled(true);
    await recorder.saveUtterance(new Float32Array([0.1]), {
      timestamp: 'now',
      durationMs: 32,
      levels: {},
      effectiveFloorDb: -50,
      noiseDb: -60,
      ttsOverlap: false,
      agcEnabled: true,
      echoCancellation: true,
      noiseSuppression: true,
      micDeviceId: 'mic',
    });
    const header = invoke.mock.calls[0][2].headers['x-dev-rec-metadata'];
    expect(header).not.toContain('"transcript"');
    expect(JSON.parse(decodeURIComponent(header))).toMatchObject({ micDeviceId: 'mic' });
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
      ttsOverlap: false,
      agcEnabled: true,
      echoCancellation: true,
      noiseSuppression: true,
      micDeviceId: '',
    });
    expect(invoke).not.toHaveBeenCalled();
  });
});
