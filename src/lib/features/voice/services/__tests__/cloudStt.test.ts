import { describe, it, expect, vi } from 'vitest';
import { createCloudStt, pcmToWavBase64, type Generate } from '../cloudStt';

const pcm = new Float32Array(16000).fill(0.2);
const make = (generate: Generate) => createCloudStt({ generate, models: ['a', 'b'], local: async () => 'local' });
const fail = (status: number, msg = 'x') => Object.assign(new Error(msg), { status });

describe('cloudStt', () => {
  it('writes a WAV header', () => expect(atob(pcmToWavBase64(pcm)).slice(0, 4)).toBe('RIFF'));
  it('blocks cloud after a location error until reset', async () => {
    const g = vi.fn().mockRejectedValue(fail(400, 'User location is not supported'));
    const s = make(g);
    expect((await s.transcribe(pcm)).source).toBe('local');
    await s.transcribe(pcm);
    expect(g).toHaveBeenCalledTimes(1);
    s.reset(); await s.transcribe(pcm);
    expect(g).toHaveBeenCalledTimes(2);
  });
  it('moves to the next model on 429', async () => {
    const g = vi.fn().mockRejectedValueOnce(fail(429)).mockResolvedValue({ text: 'မင်္ဂလာပါ' });
    expect(await make(g).transcribe(pcm)).toMatchObject({ source: 'cloud', text: 'မင်္ဂလာပါ' });
    expect(g.mock.calls[1][0].model).toBe('b');
  });
  it('creates a new timeout signal for each request', async () => {
    const g = vi.fn().mockRejectedValueOnce(fail(429)).mockResolvedValue({ text: 'ok' });
    await make(g).transcribe(pcm);
    expect(g.mock.calls[0][0].config.abortSignal).not.toBe(g.mock.calls[1][0].config.abortSignal);
  });
  it('skips silence', async () => {
    expect((await make(vi.fn()).transcribe(new Float32Array(16000))).source).toBe('skipped');
  });
});
