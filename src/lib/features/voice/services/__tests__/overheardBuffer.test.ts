import { describe, expect, it } from 'vitest';
import { OverheardBuffer } from '../overheardBuffer';

describe('OverheardBuffer', () => {
  it('caps, expires and formats session-only lines', () => {
    const buffer = new OverheardBuffer(2, 1_000);
    buffer.add('one', 'ignore', 0);
    buffer.add('two', 'ignore', 100);
    buffer.add('three', 'ignore', 200);
    expect(buffer.lines(300)).toEqual([
      '[overheard, not addressed to you] two',
      '[overheard, not addressed to you] three',
    ]);
    expect(buffer.lines(1_300)).toEqual([]);
  });

  it('clears all session memory', () => {
    const buffer = new OverheardBuffer();
    buffer.add('one', 'ignore', 0);
    buffer.clear();
    expect(buffer.lines(1)).toEqual([]);
  });

  it('deduplicates text and preserves metadata', () => {
    const buffer = new OverheardBuffer();
    buffer.add('  pass me the salt ', 'ignore', 10, {
      turnId: 7,
      confidence: 0.9,
      reason: 'Another person',
    });
    buffer.add('pass me the salt', 'ignore', 20, { turnId: 8 });
    expect(buffer.lines(30)).toEqual([
      '[overheard, not addressed to you] pass me the salt',
    ]);
    expect(buffer.preview('pass me the salt', 9)).toBe(
      '[dry-run memory preview, turn 9] pass me the salt',
    );
  });
});
