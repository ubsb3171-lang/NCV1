import { describe, expect, it } from 'vitest';
import { parseDecisionTag } from '../decisionTag';

describe('parseDecisionTag', () => {
  it('waits for partial tags and accepts a complete ignore tag', () => {
    expect(parseDecisionTag('<IG')).toBeNull();
    expect(parseDecisionTag('<IGNORE>')).toBe('ignore');
    expect(parseDecisionTag('Answer')).toBe('answer');
  });

  it.each(['', '<', '<IG', '<IGNOR', '<IGNORE', '<IGNORE>'])(
    'handles chunk boundary %s',
    (text) => {
      const result = parseDecisionTag(text);
      expect(result === null || result === 'ignore').toBe(true);
    },
  );

  it('rejects near misses and accepts leading whitespace', () => {
    expect(parseDecisionTag('<IGNORED>')).toBe('answer');
    expect(parseDecisionTag('< IGNORE>')).toBe('answer');
    expect(parseDecisionTag('  <IGNORE>answer')).toBe('ignore');
  });
});
