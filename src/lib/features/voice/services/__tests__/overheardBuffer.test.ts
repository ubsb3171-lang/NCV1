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
});
