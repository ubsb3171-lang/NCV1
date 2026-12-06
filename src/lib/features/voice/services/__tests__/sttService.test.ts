import { describe, expect, it, vi } from 'vitest';
import { encodeCloudPcm16, transcribeWithFallback, type SttProviders } from '../sttService';

const SAMPLE_RATE = 16_000;

describe('STT providers', () => {
  it('uses local STT when Local is selected', async () => {
    const providers: SttProviders = {
      cloud: { transcribe: vi.fn().mockResolvedValue('cloud text') },
      local: { transcribe: vi.fn().mockResolvedValue('local text') },
    };
    const onCloudFailure = vi.fn();

    await expect(
      transcribeWithFallback(
        'local',
        new Float32Array([0.1]),
        SAMPLE_RATE,
        onCloudFailure,
        providers,
      ),
    ).resolves.toBe('local text');
    expect(providers.local.transcribe).toHaveBeenCalledOnce();
    expect(providers.cloud.transcribe).not.toHaveBeenCalled();
    expect(onCloudFailure).not.toHaveBeenCalled();
  });

  it('uses Cloud STT when selected and does not fall back on success', async () => {
    const providers: SttProviders = {
      cloud: { transcribe: vi.fn().mockResolvedValue('cloud text') },
      local: { transcribe: vi.fn().mockResolvedValue('local text') },
    };
    const onCloudFailure = vi.fn();

    await expect(
      transcribeWithFallback(
        'cloud',
        new Float32Array([0.1]),
        SAMPLE_RATE,
        onCloudFailure,
        providers,
      ),
    ).resolves.toBe('cloud text');
    expect(providers.cloud.transcribe).toHaveBeenCalledOnce();
    expect(providers.local.transcribe).not.toHaveBeenCalled();
    expect(onCloudFailure).not.toHaveBeenCalled();
  });

  it('switches to Local after Cloud fails and reports the Cloud error', async () => {
    const cloudError = new Error('Cloud request failed');
    const providers: SttProviders = {
      cloud: { transcribe: vi.fn().mockRejectedValue(cloudError) },
      local: { transcribe: vi.fn().mockResolvedValue('local text') },
    };
    const onCloudFailure = vi.fn();
    const samples = new Float32Array([0.1]);

    await expect(
      transcribeWithFallback('cloud', samples, SAMPLE_RATE, onCloudFailure, providers),
    ).resolves.toBe('local text');
    expect(onCloudFailure).toHaveBeenCalledWith(cloudError);
    expect(providers.local.transcribe).toHaveBeenCalledWith(samples, SAMPLE_RATE);
  });
});

describe('encodeCloudPcm16', () => {
  it('converts 16 kHz float samples to little-endian PCM16', () => {
    const samples = new Float32Array(3_840);
    samples.set([-1, 0, 1]);
    samples.fill(0.25, 3);

    const pcm = encodeCloudPcm16(samples, SAMPLE_RATE);
    expect(pcm).not.toBeNull();
    const view = new DataView(pcm!.buffer);
    expect(pcm).toHaveLength(3_840 * 2);
    expect(view.getInt16(0, true)).toBe(-32_768);
    expect(view.getInt16(2, true)).toBe(0);
    expect(view.getInt16(4, true)).toBe(32_767);
  });

  it('skips audio shorter than 240 ms and silent audio', () => {
    expect(encodeCloudPcm16(new Float32Array(3_839).fill(0.5), SAMPLE_RATE)).toBeNull();
    expect(encodeCloudPcm16(new Float32Array(3_840), SAMPLE_RATE)).toBeNull();
    expect(encodeCloudPcm16(new Float32Array(3_840).fill(32 / 32_768), SAMPLE_RATE)).toBeNull();
  });

  it('rejects unsupported sample rates and utterances longer than 18 seconds', () => {
    expect(() => encodeCloudPcm16(new Float32Array(3_840).fill(0.5), 48_000)).toThrow(
      'requires 16000 Hz',
    );
    expect(() =>
      encodeCloudPcm16(new Float32Array(SAMPLE_RATE * 18 + 1).fill(0.5), SAMPLE_RATE),
    ).toThrow('cannot exceed 18 seconds');
  });

  it('accepts the 18-second maximum boundary', () => {
    const pcm = encodeCloudPcm16(new Float32Array(SAMPLE_RATE * 18).fill(0.5), SAMPLE_RATE);
    expect(pcm).toHaveLength(SAMPLE_RATE * 18 * 2);
  });
});
