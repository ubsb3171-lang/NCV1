import { describe, expect, it } from 'vitest';
import { createModelCooldown, cooldownUntilForError, nextPacificMidnight } from '../modelCooldown';

describe('modelCooldown', () => {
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
});
