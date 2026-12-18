import { describe, expect, it } from 'vitest';
import { matchesHardStop } from '../hardStop';

describe('matchesHardStop', () => {
  it('matches Burmese and English patterns', () => {
    expect(matchesHardStop('ရပ်လိုက်')).toBe(true);
    expect(matchesHardStop('Nova stop')).toBe(true);
    expect(matchesHardStop('wait')).toBe(true);
    expect(matchesHardStop('keep talking')).toBe(false);
  });
});
