import { describe, expect, it, vi } from 'vitest';
import {
  computeVadVoicedMs,
  createSpeakerIdService,
  isEnrollmentVoicedTimeEnough,
  trimSilence,
} from '../speakerIdService';

describe('speakerIdService', () => {
  it('trims leading and trailing silence', () => {
    const pcm = new Float32Array(16_000);
    pcm.fill(0);
    pcm.fill(0.5, 3_200, 6_400);
    const trimmed = trimSilence(pcm, 16_000);
    expect(trimmed.pcm.length).toBe(3_200);
    expect(trimmed.voicedMs).toBe(200);
  });

  it('rejects loud stationary noise by the 15-second voiced-time rule', async () => {
    const tone = new Float32Array(16_000 * 16);
    tone.fill(0.5);
    const infer = vi.fn().mockResolvedValue(Array(500).fill(0.1));
    const voicedMs = await computeVadVoicedMs(tone, infer);
    expect(voicedMs).toBe(0);
    expect(isEnrollmentVoicedTimeEnough(voicedMs)).toBe(false);
  });

  it('caps classification to four seconds and sends voiced time', async () => {
    const invoke = vi.fn().mockResolvedValue({
      label: 'Unknown',
      id: null,
      sim: null,
      ownerSimilarity: 0.6,
      bestOtherSimilarity: 0.4,
      unknownReason: 'grey_zone',
      pitchBand: null,
      f0Hz: null,
      latencyMs: 1,
    });
    const service = createSpeakerIdService(invoke);
    await service.classify(new Float32Array(16_000 * 5), 5_000);
    expect(invoke).toHaveBeenCalledOnce();
    expect(invoke.mock.calls[0][0]).toBe('spk_classify');
    expect(invoke.mock.calls[0][1]).toHaveLength(16_000 * 4 * 4);
    expect(invoke.mock.calls[0][2]?.headers?.['x-spk-voiced-ms']).toBe('4000');
  });

  it('returns Unknown with no similarity when classification fails', async () => {
    const service = createSpeakerIdService(vi.fn().mockRejectedValue(new Error('failed')));
    await expect(service.classify(new Float32Array(160), 10)).resolves.toEqual({
      label: 'Unknown',
      id: null,
      sim: null,
      ownerSimilarity: null,
      bestOtherSimilarity: null,
      unknownReason: 'error',
      pitchBand: null,
      f0Hz: null,
      latencyMs: 0,
    });
  });

  it('passes capture AGC setting in status and enroll headers', async () => {
    const invoke = vi
      .fn()
      .mockResolvedValueOnce({
        modelInstalled: true,
        modelSha256: 'abc',
        ownerEnrolled: true,
        ownerName: 'Owner',
        needsReenroll: false,
        captureMismatch: true,
      })
      .mockResolvedValueOnce({ ok: true, reason: null, voicedMs: 16_000 });
    const service = createSpeakerIdService(invoke);

    const status = await service.status(false);
    expect(status.captureMismatch).toBe(true);
    expect(invoke.mock.calls[0][0]).toBe('spk_status');
    expect(invoke.mock.calls[0][1]).toEqual({ agc: false });

    await service.enroll('Owner', [{ pcm: new Float32Array(16_000), voicedMs: 1_000 }], false);
    expect(invoke.mock.calls[1][0]).toBe('spk_enroll');
    expect(invoke.mock.calls[1][2]?.headers?.['x-spk-capture-agc']).toBe('false');
  });
});
