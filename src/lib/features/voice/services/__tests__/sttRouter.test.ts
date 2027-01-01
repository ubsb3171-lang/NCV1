import { describe, expect, it, vi } from 'vitest';
import { createSttRouter, STT_TIMEOUT_MS } from '../sttRouter';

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
    let receivedAudio: Float32Array | undefined;
    const cloud = vi.fn(async (audio: Float32Array) => {
      receivedAudio = audio;
      return { text: 'cloud', provider: 'cloud' as const, latencyMs: 2 };
    });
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
    expect(receivedAudio).toBe(pcm);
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

  it('records an empty provider in fallbackFrom when the next provider succeeds', async () => {
    const router = createSttRouter({
      live: vi.fn(async () => ({ text: '', provider: 'live' as const })),
      cloud: vi.fn(async () => ({ text: 'cloud', provider: 'cloud' as const, latencyMs: 2 })),
      local: vi.fn(),
      getSttMode: () => 'live',
      getAllowCloudStt: () => true,
      clock: () => 0,
    });

    await expect(router.transcribeSegment(new Float32Array(1600), 16000)).resolves.toMatchObject({
      text: 'cloud',
      provider: 'cloud',
      fallbackFrom: ['live'],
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

  it('does not cool down providers when every provider returns an empty transcript', async () => {
    let now = 0;
    const live = vi.fn(async () => ({ text: '', provider: 'live' as const }));
    const cloud = vi.fn(async () => ({ text: '', provider: 'cloud' as const }));
    const local = vi.fn(async () => ({ text: '', provider: 'local' as const }));
    const router = createSttRouter({
      live,
      cloud,
      local,
      getSttMode: () => 'live',
      getAllowCloudStt: () => true,
      clock: () => now,
    });

    await expect(router.transcribeSegment(new Float32Array(1600), 16000)).resolves.toMatchObject({
      text: '',
      provider: 'local',
    });
    now = 1;
    await router.transcribeSegment(new Float32Array(1600), 16000);
    expect(live).toHaveBeenCalledTimes(2);
    expect(cloud).toHaveBeenCalledTimes(2);
    expect(local).toHaveBeenCalledTimes(2);
  });

  it('aborts timed-out provider attempts and clears timers on reset', async () => {
    vi.useFakeTimers();
    try {
      let receivedSignal: AbortSignal | undefined;
      const router = createSttRouter({
        live: vi.fn((_pcm, _rate, signal) => {
          receivedSignal = signal;
          return new Promise<{ text: string; provider: 'live' }>(() => {});
        }),
        cloud: vi.fn(async () => ({ text: 'cloud', provider: 'cloud' as const })),
        local: vi.fn(),
        getSttMode: () => 'live',
        getAllowCloudStt: () => true,
        clock: () => 0,
      });
      const pending = router.transcribeSegment(new Float32Array(1600), 16000);
      await vi.advanceTimersByTimeAsync(0);
      router.reset();
      await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
      expect(receivedSignal?.aborted).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('aborts a provider that times out, then uses the next provider', async () => {
    vi.useFakeTimers();
    try {
      let receivedSignal: AbortSignal | undefined;
      const cloud = vi.fn(async () => ({ text: 'cloud', provider: 'cloud' as const }));
      const router = createSttRouter({
        live: vi.fn((_pcm, _rate, signal) => {
          receivedSignal = signal;
          return new Promise<{ text: string; provider: 'live' }>(() => {});
        }),
        cloud,
        local: vi.fn(),
        getSttMode: () => 'live',
        getAllowCloudStt: () => true,
        clock: () => 0,
      });
      const pending = router.transcribeSegment(new Float32Array(1600), 16000);
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(STT_TIMEOUT_MS.live);
      await expect(pending).resolves.toMatchObject({ provider: 'cloud', text: 'cloud' });
      expect(receivedSignal?.aborted).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('clears attempt timers when the call signal aborts', async () => {
    vi.useFakeTimers();
    try {
      const callController = new AbortController();
      let providerSignal: AbortSignal | undefined;
      const router = createSttRouter({
        live: vi.fn((_pcm, _rate, signal) => {
          providerSignal = signal;
          return new Promise<{ text: string; provider: 'live' }>(() => {});
        }),
        cloud: vi.fn(),
        local: vi.fn(),
        getSttMode: () => 'live',
        getAllowCloudStt: () => true,
        clock: () => 0,
      });
      const pending = router.transcribeSegment(
        new Float32Array(1600),
        16000,
        callController.signal,
      );
      await vi.advanceTimersByTimeAsync(0);
      callController.abort();
      await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
      expect(providerSignal?.aborted).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('returns local empty speech after Live and cloud throw', async () => {
    const router = createSttRouter({
      live: vi.fn(async () => {
        throw new Error('live');
      }),
      cloud: vi.fn(async () => {
        throw new Error('cloud');
      }),
      local: vi.fn(async () => ({ text: '', provider: 'local' as const })),
      getSttMode: () => 'live',
      getAllowCloudStt: () => true,
      clock: () => 0,
    });
    await expect(router.transcribeSegment(new Float32Array(1600), 16000)).resolves.toMatchObject({
      text: '',
      provider: 'local',
      fallbackFrom: ['live', 'cloud'],
    });
  });

  it('returns cloud empty speech after Live throws and local throws', async () => {
    const router = createSttRouter({
      live: vi.fn(async () => {
        throw new Error('live');
      }),
      cloud: vi.fn(async () => ({ text: '', provider: 'cloud' as const })),
      local: vi.fn(async () => {
        throw new Error('local');
      }),
      getSttMode: () => 'live',
      getAllowCloudStt: () => true,
      clock: () => 0,
    });
    await expect(router.transcribeSegment(new Float32Array(1600), 16000)).resolves.toMatchObject({
      text: '',
      provider: 'cloud',
      fallbackFrom: ['live'],
    });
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
