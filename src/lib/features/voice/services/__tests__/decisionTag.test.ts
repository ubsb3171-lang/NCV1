import { describe, expect, it } from 'vitest';
import { parseDecisionTag } from '../decisionTag';

describe('parseDecisionTag', () => {
  it('waits for partial tags and accepts a complete ignore tag', () => {
    expect(parseDecisionTag('<IG')).toBeNull();
    expect(parseDecisionTag('<IGNORE>')).toBe('ignore');
    expect(parseDecisionTag('Answer')).toBe('answer');
  });
});
