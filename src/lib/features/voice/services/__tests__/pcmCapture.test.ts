import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildCaptureConstraints, startPcmCapture } from '../pcmCapture';

describe('buildCaptureConstraints', () => {
  it('builds consistent 16 kHz mono capture constraints with optional deviceId', () => {
    expect(buildCaptureConstraints({ autoGainControl: true })).toEqual({
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      sampleRate: 16_000,
    });
    expect(buildCaptureConstraints({ autoGainControl: false, deviceId: 'mic-2' })).toEqual({
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: false,
      sampleRate: 16_000,
      deviceId: { exact: 'mic-2' },
    });
  });
});

describe('startPcmCapture', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uses call getUserMedia constraints, nova-capture worklet, and resamples to 16 kHz mono PCM', async () => {
    const addModule = vi.fn().mockResolvedValue(undefined);
    const close = vi.fn().mockResolvedValue(undefined);
    const stopTrack = vi.fn();
    let capturedNode: {
      port: { onmessage: ((e: MessageEvent<Float32Array>) => void) | null };
    } | null = null;

    class FakeAudioContext {
      sampleRate = 32_000;
      state = 'running';
      destination = {};
      audioWorklet = { addModule };
      resume = vi.fn().mockResolvedValue(undefined);
      close = close;
      createMediaStreamSource = vi.fn().mockReturnValue({
        connect: vi.fn(),
        disconnect: vi.fn(),
      });
      createGain = vi.fn().mockReturnValue({
        gain: { value: 1 },
        connect: vi.fn(),
        disconnect: vi.fn(),
      });
    }

    class FakeWorkletNode {
      port = { onmessage: null as ((e: MessageEvent<Float32Array>) => void) | null };
      connect = vi.fn();
      disconnect = vi.fn();
      constructor() {
        // eslint-disable-next-line @typescript-eslint/no-this-alias
        capturedNode = this;
      }
    }

    const getUserMedia = vi.fn().mockResolvedValue({
      getAudioTracks: () => [{ getSettings: () => ({ autoGainControl: false }) }],
      getTracks: () => [{ stop: stopTrack }],
    });

    vi.stubGlobal('AudioContext', FakeAudioContext);
    vi.stubGlobal('AudioWorkletNode', FakeWorkletNode);
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });

    const session = await startPcmCapture({ deviceId: 'mic-1', autoGainControl: false });
    expect(getUserMedia).toHaveBeenCalledWith({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: false,
        sampleRate: 16_000,
        deviceId: { exact: 'mic-1' },
      },
    });
    expect(addModule).toHaveBeenCalledWith('/worklets/capture.js');
    expect(session.actualAutoGainControl).toBe(false);

    // Send 512 samples at 32 kHz -> resampled to 256 samples at 16 kHz.
    const input = new Float32Array(512).fill(0.25);
    capturedNode!.port.onmessage?.({ data: input } as MessageEvent<Float32Array>);

    const pcm = await session.stop();
    expect(pcm).toBeInstanceOf(Float32Array);
    expect(pcm.length).toBe(256);
    expect(stopTrack).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  });
});
