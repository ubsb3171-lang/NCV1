import { afterEach, describe, it, expect, vi } from 'vitest';
import {
  createModelCooldown,
  createPersistedModelCooldown,
} from '$lib/features/chat/services/modelCooldown';
import { sharedModelCooldown } from '$lib/features/chat/services/modelCooldown';
import { createCloudStt, pcmToWavBase64, type Generate } from '../cloudStt';

const pcm = new Float32Array(16000).fill(0.2);
const make = (generate: Generate) =>
  createCloudStt({ generate, models: ['a', 'b'], local: async () => 'local' });
const fail = (status: number, msg = 'x') => Object.assign(new Error(msg), { status });

describe('cloudStt', () => {
  afterEach(() => sharedModelCooldown.reset());
  it('writes a WAV header', () => expect(atob(pcmToWavBase64(pcm)).slice(0, 4)).toBe('RIFF'));
  it('sends the default model an inline WAV audio part', async () => {
    const g = vi.fn().mockResolvedValue({ text: 'ok' });
    const s = createCloudStt({
      generate: g,
      models: ['gemini-3.8-flash'],
      local: async () => 'local',
    });

    await s.transcribe(pcm);

    expect(g).toHaveBeenCalledTimes(1);
    const request = g.mock.calls[0][0];
    expect(request.model).toBe('gemini-3.8-flash');
    expect(request.contents[0]).toEqual({ text: expect.any(String) });
    expect(request.contents[1].inlineData.mimeType).toBe('audio/wav');
    expect(atob(request.contents[1].inlineData.data).slice(0, 4)).toBe('RIFF');
  });
  it('blocks cloud after a location error until reset', async () => {
    const g = vi.fn().mockRejectedValue(fail(400, 'User location is not supported'));
    const s = make(g);
    expect((await s.transcribe(pcm)).source).toBe('local');
    await s.transcribe(pcm);
    expect(g).toHaveBeenCalledTimes(1);
    s.reset();
    await s.transcribe(pcm);
    expect(g).toHaveBeenCalledTimes(2);
  });
  it('moves to the next model on 429', async () => {
    const g = vi.fn().mockRejectedValueOnce(fail(429)).mockResolvedValue({ text: 'မင်္ဂလာပါ' });
    expect(await make(g).transcribe(pcm)).toMatchObject({ source: 'cloud', text: 'မင်္ဂလာပါ' });
    expect(g.mock.calls[1][0].model).toBe('b');
  });
  it('skips shared blocked models and records the block', async () => {
    const cooldown = createModelCooldown(() => 1_000);
    cooldown.block('a', 2_000);
    const g = vi.fn().mockResolvedValue({ text: 'ok' });
    const s = createCloudStt({
      generate: g,
      models: ['a', 'b'],
      local: async () => 'local',
      cooldown,
    });
    await s.transcribe(pcm);
    expect(g.mock.calls[0][0].model).toBe('b');
  });
  it('fresh store skips a persisted blocked model on the very first cloud call', async () => {
    const storage = new Map<string, string>();
    const local = {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    };
    const first = createPersistedModelCooldown({ storage: local, clock: () => 1_000 });
    first.activateApiKey('key-a');
    first.block('a', 2_000);
    const restarted = createPersistedModelCooldown({ storage: local, clock: () => 1_000 });
    const g = vi.fn().mockResolvedValue({ text: 'ok' });
    const s = createCloudStt({
      generate: g,
      models: ['a', 'b'],
      local: async () => 'local',
      cooldown: restarted,
    });
    await s.transcribe(pcm);
    expect(g.mock.calls[0][0].model).toBe('b');
  });
  it('creates a new timeout signal for each request', async () => {
    const g = vi.fn().mockRejectedValueOnce(fail(429)).mockResolvedValue({ text: 'ok' });
    await make(g).transcribe(pcm);
    expect(g.mock.calls[0][0].config.abortSignal).not.toBe(g.mock.calls[1][0].config.abortSignal);
  });
  it('skips silence', async () => {
    expect((await make(vi.fn()).transcribe(new Float32Array(16000))).source).toBe('skipped');
  });
  it('user abort is skipped: no Local STT, no retry, no model rotation', async () => {
    const ctrl = new AbortController();
    const local = vi.fn(async () => 'local');
    const g = vi.fn().mockImplementation(async () => {
      ctrl.abort();
      throw new Error('The operation was aborted');
    });
    const s = createCloudStt({ generate: g, models: ['a', 'b'], local });
    expect(await s.transcribe(pcm, 16000, ctrl.signal)).toEqual({ text: '', source: 'skipped' });
    expect(g).toHaveBeenCalledTimes(1);
    expect(local).not.toHaveBeenCalled();
  });
  it('an already-aborted signal makes no request', async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const g = vi.fn();
    expect((await make(g).transcribe(pcm, 16000, ctrl.signal)).source).toBe('skipped');
    expect(g).not.toHaveBeenCalled();
  });
  it('without a user signal a network error still falls back to Local STT', async () => {
    const g = vi.fn().mockRejectedValue(new Error('Failed to fetch'));
    expect((await make(g).transcribe(pcm)).source).toBe('local');
  });
  it('bad request never blocks a model', async () => {
    const g = vi.fn().mockRejectedValue(fail(400, 'bad request'));
    const s = make(g);
    await s.transcribe(pcm);
    await s.transcribe(pcm);
    expect(g).toHaveBeenCalledTimes(2);
  });
});
