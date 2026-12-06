import { describe, expect, it, vi } from 'vitest';
import {
  collectVoiceInput,
  encodeCloudPcm16,
  type CloudAudioRequester,
  type SttProvider,
} from '../sttService';

const SAMPLE_RATE = 16_000;

describe('STT providers', () => {
  it('uses local STT when Local is selected', async () => {
    const cloudAudio: CloudAudioRequester = vi.fn();
    const local: SttProvider = { transcribe: vi.fn().mockResolvedValue(' local text ') };
    const onCloudFailure = vi.fn();
    const samples = new Float32Array([0.1]);

    await expect(
      collectVoiceInput('local', samples, SAMPLE_RATE, [], onCloudFailure, cloudAudio, local),
    ).resolves.toEqual({ kind: 'local', transcript: 'local text' });
    expect(local.transcribe).toHaveBeenCalledWith(samples, SAMPLE_RATE);
    expect(cloudAudio).not.toHaveBeenCalled();
    expect(onCloudFailure).not.toHaveBeenCalled();
  });

  it('gets a transcript and answer from one Cloud request', async () => {
    const history = [{ role: 'user' as const, text: 'Previous question' }];
    const cloudAudio: CloudAudioRequester = vi.fn().mockResolvedValue({
      transcript: ' cloud text ',
      answer: ' cloud answer ',
    });
    const local: SttProvider = { transcribe: vi.fn() };
    const onCloudFailure = vi.fn();
    const samples = new Float32Array([0.1]);

    await expect(
      collectVoiceInput('cloud', samples, SAMPLE_RATE, history, onCloudFailure, cloudAudio, local),
    ).resolves.toEqual({
      kind: 'cloud',
      transcript: 'cloud text',
      answer: 'cloud answer',
    });
    expect(cloudAudio).toHaveBeenCalledWith(samples, SAMPLE_RATE, history);
    expect(cloudAudio).toHaveBeenCalledOnce();
    expect(local.transcribe).not.toHaveBeenCalled();
    expect(onCloudFailure).not.toHaveBeenCalled();
  });

  it('falls back to Local STT after Cloud audio fails', async () => {
    const cloudError = new Error('Cloud request failed');
    const cloudAudio: CloudAudioRequester = vi.fn().mockRejectedValue(cloudError);
    const local: SttProvider = { transcribe: vi.fn().mockResolvedValue('local text') };
    const onCloudFailure = vi.fn();
    const samples = new Float32Array([0.1]);

    await expect(
      collectVoiceInput('cloud', samples, SAMPLE_RATE, [], onCloudFailure, cloudAudio, local),
    ).resolves.toEqual({ kind: 'local', transcript: 'local text' });
    expect(onCloudFailure).toHaveBeenCalledWith(cloudError);
    expect(local.transcribe).toHaveBeenCalledWith(samples, SAMPLE_RATE);
  });

  it('does not send empty Cloud audio or fall back when no speech was captured', async () => {
    const cloudAudio: CloudAudioRequester = vi.fn().mockResolvedValue(null);
    const local: SttProvider = { transcribe: vi.fn() };
    const onCloudFailure = vi.fn();

    await expect(
      collectVoiceInput(
        'cloud',
        new Float32Array(3_839),
        SAMPLE_RATE,
        [],
        onCloudFailure,
        cloudAudio,
        local,
      ),
    ).resolves.toEqual({ kind: 'empty' });
    expect(local.transcribe).not.toHaveBeenCalled();
    expect(onCloudFailure).not.toHaveBeenCalled();
  });

  it('silently skips an empty Cloud transcript without retrying it locally', async () => {
    const cloudAudio: CloudAudioRequester = vi.fn().mockResolvedValue({
      transcript: ' ',
      answer: '',
    });
    const local: SttProvider = { transcribe: vi.fn() };
    const onCloudFailure = vi.fn();

    await expect(
      collectVoiceInput(
        'cloud',
        new Float32Array(SAMPLE_RATE).fill(0.5),
        SAMPLE_RATE,
        [],
        onCloudFailure,
        cloudAudio,
        local,
      ),
    ).resolves.toEqual({ kind: 'empty' });
    expect(local.transcribe).not.toHaveBeenCalled();
    expect(onCloudFailure).not.toHaveBeenCalled();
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

  it('skips audio shorter than 240 ms, silent audio, and PCM below the signal threshold', () => {
    expect(encodeCloudPcm16(new Float32Array(3_839).fill(0.5), SAMPLE_RATE)).toBeNull();
    expect(encodeCloudPcm16(new Float32Array(3_840), SAMPLE_RATE)).toBeNull();
    expect(encodeCloudPcm16(new Float32Array(3_840).fill(32 / 32_768), SAMPLE_RATE)).toBeNull();
    expect(encodeCloudPcm16(new Float32Array(3_840).fill(32.1 / 32_768), SAMPLE_RATE)).toBeNull();
    expect(encodeCloudPcm16(new Float32Array(3_840).fill(33 / 32_768), SAMPLE_RATE)).not.toBeNull();
  });

  it('accepts common hardware sample rates and rejects unsupported rates or long audio', () => {
    const at48k = encodeCloudPcm16(new Float32Array(11_520).fill(0.5), 48_000);
    expect(at48k).toHaveLength(11_520 * 2);
    expect(() => encodeCloudPcm16(new Float32Array(3_840).fill(0.5), 7_999)).toThrow(
      'supports sample rates',
    );
    expect(() => encodeCloudPcm16(new Float32Array(3_840).fill(0.5), 96_001)).toThrow(
      'supports sample rates',
    );
    expect(() =>
      encodeCloudPcm16(new Float32Array(48_000 * 18 + 1).fill(0.5), 48_000),
    ).toThrow('cannot exceed 18 seconds');
  });

  it('accepts the 18-second maximum boundary', () => {
    const pcm = encodeCloudPcm16(new Float32Array(SAMPLE_RATE * 18).fill(0.5), SAMPLE_RATE);
    expect(pcm).toHaveLength(SAMPLE_RATE * 18 * 2);
  });
});
