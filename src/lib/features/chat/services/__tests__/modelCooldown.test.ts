import { afterEach, describe, expect, it, vi } from 'vitest';
import { GoogleGenAI } from '@google/genai';
import {
  createModelCooldown,
  createPersistedModelCooldown,
  cooldownUntilForError,
  nextPacificMidnight,
} from '../modelCooldown';

describe('modelCooldown', () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('skips a blocked model and unblocks after the window', () => {
    let now = 1_000;
    const cooldown = createModelCooldown(() => now);
    cooldown.block('model-a', now + 60_000);

    expect(cooldown.available(['model-a', 'model-b'])).toEqual(['model-b']);
    now += 60_000;
    expect(cooldown.available(['model-a', 'model-b'])).toEqual(['model-a', 'model-b']);
  });

  it('uses the next Pacific midnight for PerDay quota errors', () => {
    const now = Date.parse('2026-03-08T12:00:00Z');
    const error = {
      status: 429,
      details: [
        {
          '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
          violations: [{ quotaId: 'GenerateContentRequestsPerDayPerProject' }],
        },
        {
          '@type': 'type.googleapis.com/google.rpc.RetryInfo',
          retryDelay: '2s',
        },
      ],
    };

    expect(cooldownUntilForError(error, 'quota', now)).toBe(nextPacificMidnight(now));
    expect(nextPacificMidnight(now)).toBe(Date.parse('2026-03-09T07:00:00Z'));
  });

  it('uses retryDelay for PerMinute quota errors and falls back to 60 seconds', () => {
    const now = Date.parse('2026-07-01T12:00:00Z');
    const minute = {
      status: 429,
      details: [
        {
          '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
          violations: [{ quotaId: 'GenerateContentRequestsPerMinutePerProject' }],
        },
        {
          '@type': 'type.googleapis.com/google.rpc.RetryInfo',
          retryDelay: '12s',
        },
      ],
    };
    expect(cooldownUntilForError(minute, 'quota', now)).toBe(now + 12_000);

    expect(
      cooldownUntilForError(
        {
          status: 429,
          details: [
            {
              '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
              violations: [{ quotaId: 'GenerateContentRequestsPerMinutePerProject' }],
            },
          ],
        },
        'quota',
        now,
      ),
    ).toBe(now + 60_000);
  });

  it('uses the existing server cooldown and a defensive 60-second quota fallback', () => {
    const now = Date.parse('2026-07-01T12:00:00Z');
    expect(cooldownUntilForError({ status: 503 }, 'server', now)).toBe(now + 30_000);
    expect(cooldownUntilForError({ status: 429 }, 'quota', now)).toBe(now + 60_000);
  });

  it('reads Rust command quota metadata suffixes', () => {
    const now = Date.parse('2026-03-08T12:00:00Z');
    expect(
      cooldownUntilForError(
        'HTTP 429: Quota exceeded\nnova_quota_id=GenerateContentRequestsPerDayPerProject',
        'quota',
        now,
      ),
    ).toBe(nextPacificMidnight(now));
    expect(
      cooldownUntilForError('HTTP 429: Quota exceeded\nnova_retry_delay=12s', 'quota', now),
    ).toBe(now + 12_000);
  });

  it('reads nested ApiError.message details from the real SDK generateContent', async () => {
    const now = Date.parse('2026-03-08T12:00:00Z');
    globalThis.fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            error: {
              code: 429,
              message: 'Quota exceeded',
              status: 'RESOURCE_EXHAUSTED',
              details: [
                {
                  '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
                  violations: [{ quotaId: 'GenerateContentRequestsPerDayPerProject' }],
                },
              ],
            },
          }),
          { status: 429, headers: { 'Content-Type': 'application/json' } },
        ),
    );
    const ai = new GoogleGenAI({ apiKey: 'test-key', httpOptions: { apiVersion: 'v1beta' } });
    let error: unknown;
    try {
      await ai.models.generateContent({ model: 'gemini-test', contents: 'hello' });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(Error);
    expect(cooldownUntilForError(error, 'quota', now)).toBe(nextPacificMidnight(now));
  });

  it('reads nested ApiError.message details from the real SDK generateContentStream', async () => {
    const now = Date.parse('2026-07-01T12:00:00Z');
    globalThis.fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            error: {
              code: 429,
              message: 'Quota exceeded',
              status: 'RESOURCE_EXHAUSTED',
              details: [
                {
                  '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
                  violations: [{ quotaId: 'GenerateContentRequestsPerMinutePerProject' }],
                },
                {
                  '@type': 'type.googleapis.com/google.rpc.RetryInfo',
                  retryDelay: '12s',
                },
              ],
            },
          }),
          { status: 429, headers: { 'Content-Type': 'application/json' } },
        ),
    );
    const ai = new GoogleGenAI({ apiKey: 'test-key', httpOptions: { apiVersion: 'v1beta' } });
    let error: unknown;
    try {
      await ai.models.generateContentStream({ model: 'gemini-test', contents: 'hello' });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(Error);
    expect(cooldownUntilForError(error, 'quota', now)).toBe(now + 12_000);
  });

  it('persists blocks by API-key hash and loads them after a new store', () => {
    const storage = new Map<string, string>();
    const local = {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    };
    let now = 1_000;
    const first = createPersistedModelCooldown({ storage: local, clock: () => now });
    first.activateApiKey('key-a');
    first.block('model-a', now + 60_000);
    expect(first.isBlocked('model-a')).toBe(true);

    const restarted = createPersistedModelCooldown({ storage: local, clock: () => now });
    restarted.activateApiKey('key-a');
    expect(restarted.isBlocked('model-a')).toBe(true);
    restarted.activateApiKey('key-b');
    expect(restarted.isBlocked('model-a')).toBe(false);
    restarted.activateApiKey('key-a');
    expect(restarted.isBlocked('model-a')).toBe(true);
    expect([...storage.values()].join()).not.toContain('key-a');
  });

  it('loads the active key hash immediately on a fresh store', () => {
    const storage = new Map<string, string>();
    const local = {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    };
    const first = createPersistedModelCooldown({ storage: local, clock: () => 1_000 });
    first.activateApiKey('key-a');
    first.block('model-a', 2_000);
    const restarted = createPersistedModelCooldown({ storage: local, clock: () => 1_000 });
    expect(restarted.isBlocked('model-a')).toBe(true);
  });

  it('uses PerDay when any quota violation is PerDay', () => {
    const now = Date.parse('2026-03-08T12:00:00Z');
    const error = {
      status: 429,
      details: [
        {
          '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
          violations: [
            { quotaId: 'GenerateContentRequestsPerMinutePerProject' },
            { quotaId: 'GenerateContentRequestsPerDayPerProject' },
          ],
        },
      ],
    };
    expect(cooldownUntilForError(error, 'quota', now)).toBe(nextPacificMidnight(now));
  });

  it('different API keys have separate persisted blocks', () => {
    const storage = new Map<string, string>();
    const local = {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    };
    const cooldown = createPersistedModelCooldown({ storage: local, clock: () => 1_000 });
    cooldown.activateApiKey('key-a');
    cooldown.block('model-a', 2_000);
    cooldown.activateApiKey('key-b');
    expect(cooldown.isBlocked('model-a')).toBe(false);
    cooldown.block('model-a', 2_000);
    cooldown.activateApiKey('key-a');
    expect(cooldown.isBlocked('model-a')).toBe(true);
    cooldown.activateApiKey('key-b');
    expect(cooldown.isBlocked('model-a')).toBe(true);
  });

  it('survives corrupt persisted storage', () => {
    const storage = {
      getItem: () => '{bad json',
      setItem: vi.fn(),
      removeItem: vi.fn(),
    };
    const cooldown = createPersistedModelCooldown({ storage, clock: () => 1_000 });
    expect(() => cooldown.activateApiKey('key-a')).not.toThrow();
    expect(cooldown.available(['model-a'])).toEqual(['model-a']);
  });
});
