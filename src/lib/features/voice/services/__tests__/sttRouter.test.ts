import { describe, expect, it, vi } from 'vitest';
import { createSttRouter } from '../sttRouter';

describe('createSttRouter', () => {
  it('calls Live first and stops after success', async () => {
    const live = vi.fn(async () => ({ text: 'live', provider: 'live' as const, latencyMs: 1 }));
    const cloud = vi.fn();
    const local = vi.fn();
    const router = createSttRouter({
      live,
      cloud,
      local,
      getSttMode: () => 'live',
      getAllowCloudStt: () => true,
      clock: () => 0,
    });

    await expect(router.transcribeSegment(new Float32Array(1600), 16000)).resolves.toMatchObject({
      text: 'live',
      provider: 'live',
    });
    expect(cloud).not.toHaveBeenCalled();
    expect(local).not.toHaveBeenCalled();
  });

  it('falls back from Live to cloud with the same buffered audio', async () => {
    const pcm = new Float32Array(1600);
    const live = vi.fn(async () => {
      throw new Error('live failed');
    });
    const cloud = vi.fn(async (audio: Float32Array) => ({
      text: 'cloud',
      provider: 'cloud' as const,
      latencyMs: 2,
    }));
    const local = vi.fn();
    const router = createSttRouter({
      live,
      cloud,
      local,
      getSttMode: () => 'live',
      getAllowCloudStt: () => true,
      clock: () => 0,
    });

    await expect(router.transcribeSegment(pcm, 16000)).resolves.toMatchObject({
      text: 'cloud',
      provider: 'cloud',
    });
    expect(cloud.mock.calls[0]?.[0]).toBe(pcm);
  });

  it('falls back from cloud to local', async () => {
    const router = createSttRouter({
      live: vi.fn(async () => {
        throw new Error('live failed');
      }),
      cloud: vi.fn(async () => {
        throw new Error('cloud failed');
      }),
      local: vi.fn(async () => ({ text: 'local', provider: 'local' as const, latencyMs: 3 })),
      getSttMode: () => 'live',
      getAllowCloudStt: () => true,
      clock: () => 0,
    });
    await expect(router.transcribeSegment(new Float32Array(1600), 16000)).resolves.toMatchObject({
      provider: 'local',
      text: 'local',
    });
  });

  it('skips providers in cooldown and retries after the window', async () => {
    let now = 0;
    const live = vi
      .fn()
      .mockRejectedValueOnce(new Error('live failed'))
      .mockResolvedValueOnce({ text: 'live again', provider: 'live' as const, latencyMs: 1 });
    const router = createSttRouter({
      live,
      cloud: vi.fn(async () => ({ text: 'cloud', provider: 'cloud' as const, latencyMs: 1 })),
      local: vi.fn(async () => ({ text: 'local', provider: 'local' as const, latencyMs: 1 })),
      getSttMode: () => 'live',
      getAllowCloudStt: () => true,
      clock: () => now,
    });

    await expect(router.transcribeSegment(new Float32Array(1600), 16000)).resolves.toMatchObject({
      provider: 'cloud',
    });
    now = 31_000;
    await expect(router.transcribeSegment(new Float32Array(1600), 16000)).resolves.toMatchObject({
      provider: 'live',
    });
  });

  it('allowCloudStt false never calls Live or cloud', async () => {
    const live = vi.fn();
    const cloud = vi.fn();
    const local = vi.fn(async () => ({ text: 'local', provider: 'local' as const, latencyMs: 1 }));
    const router = createSttRouter({
      live,
      cloud,
      local,
      getSttMode: () => 'live',
      getAllowCloudStt: () => false,
      clock: () => 0,
    });
    await router.transcribeSegment(new Float32Array(1600), 16000);
    expect(live).not.toHaveBeenCalled();
    expect(cloud).not.toHaveBeenCalled();
    expect(local).toHaveBeenCalledTimes(1);
  });

  it('reports all failed and records sttAllFailed', async () => {
    const router = createSttRouter({
      live: vi.fn(async () => {
        throw new Error('live');
      }),
      cloud: vi.fn(async () => {
        throw new Error('cloud');
      }),
      local: vi.fn(async () => {
        throw new Error('local');
      }),
      getSttMode: () => 'live',
      getAllowCloudStt: () => true,
      clock: () => 0,
    });
    await expect(router.transcribeSegment(new Float32Array(1600), 16000)).rejects.toThrow(
      'stt_all_failed',
    );
  });
});
