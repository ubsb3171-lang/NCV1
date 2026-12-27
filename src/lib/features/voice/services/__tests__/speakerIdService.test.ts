import { describe, expect, it, vi } from 'vitest';
import { createSpeakerIdService, trimSilence } from '../speakerIdService';

describe('speakerIdService', () => {
  it('trims leading and trailing silence', () => {
    const pcm = new Float32Array(16_000);
    pcm.fill(0);
    pcm.fill(0.5, 3_200, 6_400);
    const trimmed = trimSilence(pcm, 16_000);
    expect(trimmed.pcm.length).toBe(3_200);
    expect(trimmed.voicedMs).toBe(200);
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
});
