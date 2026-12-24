import { describe, expect, it } from 'vitest';
import { createAnswerGuard } from '../answerGuard';

function run(chunks: string[]): string {
  const guard = createAnswerGuard();
  return chunks.map((chunk) => guard.push(chunk)).join('') + guard.flush();
}

describe('answerGuard', () => {
  it('passes normal answers through immediately', () => {
    const guard = createAnswerGuard();
    expect(guard.push('Hello')).toBe('Hello');
    expect(guard.push(' there')).toBe(' there');
    expect(guard.flush()).toBe('');
  });

  it('strips a leading overheard tag, even split across chunks', () => {
    expect(run(['[overheard, not ', 'addressed to you] Hello.'])).toBe('Hello.');
    expect(run(['[over', 'heard, not addressed to you]', ' အဲဒီမှာ']).trim()).toBe('အဲဒီမှာ');
  });

  it('keeps answers that merely start with another bracket', () => {
    expect(run(['[note] ok'])).toBe('[note] ok');
    expect(run(['[ov'])).toBe('[ov');
  });

  it('drops a tag that never closes', () => {
    expect(run(['[overheard, not addressed'])).toBe('');
  });
});
