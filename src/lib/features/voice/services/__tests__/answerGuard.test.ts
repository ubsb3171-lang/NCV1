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

  it.each([
    ['[interrupted by the user]', 'interrupted by the user'],
    ['[Interrupted]', 'interrupted'],
    ['[cut off]', 'cut off'],
    ['[overheard, not addressed to you]', 'overheard'],
    ['[noise]', 'noise'],
    ['[music]', 'music'],
    ['[silence]', 'silence'],
    ['[inaudible]', 'inaudible'],
    ['[laughs]', 'laughs'],
    ['[system note]', 'system'],
    ['(interrupted by caller)', 'interrupted'],
    ['<assistant note>', 'assistant'],
    ['[Nova speaking]', 'nova'],
  ])('removes denied meta segment %s wherever it appears', (segment) => {
    expect(run([`Before ${segment} after`])).toBe('Before after');
  });

  it('removes meta segments split across stream chunks and different casing', () => {
    expect(run(['Before [Inter', 'rupted by ', 'the user] after'])).toBe('Before after');
    expect(run(['[overheard, not ', 'addressed to you] Hello.'])).toBe('Hello.');
  });

  it('preserves ordinary bracketed content and link labels', () => {
    expect(run(['Values [1, 2, 3]; မြန်မာစာ [မှတ်စု] and [guide](https://example.test).'])).toBe(
      'Values [1, 2, 3]; မြန်မာစာ [မှတ်စု] and [guide](https://example.test).',
    );
  });
});
