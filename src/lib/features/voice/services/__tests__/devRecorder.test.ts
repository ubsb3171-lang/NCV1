import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DevRecorder, DEV_RECORDER_STORAGE_KEY } from '../devRecorder';

describe('DevRecorder', () => {
  beforeEach(() => localStorage.clear());

  it('does not invoke while disabled', async () => {
    const invoke = vi.fn();
    const recorder = new DevRecorder(invoke);
    recorder.setEnabled(false);
    await expect(recorder.saveUtterance(new Float32Array(512), {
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
    })).resolves.toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('saves exactly once with metadata and no transcript', async () => {
    const invoke = vi.fn().mockResolvedValue('ok');
    const recorder = new DevRecorder(invoke);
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
    expect(JSON.parse(json)).toMatchObject({
      tag: 'Other person',
      language: 'Mixed',
      micDeviceId: 'mic-1',
      kind: 'utterance',
    });
  });

  it('stops recording after an IPC error and never throws', async () => {
    const invoke = vi.fn().mockRejectedValue(new Error('disk full'));
    const recorder = new DevRecorder(invoke);
    recorder.setEnabled(true);
    await expect(recorder.saveUtterance(new Float32Array(512), {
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
    })).resolves.toBeNull();
    expect(recorder.enabled).toBe(false);
    expect(localStorage.getItem(DEV_RECORDER_STORAGE_KEY)).toBe('false');
  });

  it('defaults disabled', () => {
    const recorder = new DevRecorder(vi.fn());
    expect(recorder.enabled).toBe(false);
  });
});
