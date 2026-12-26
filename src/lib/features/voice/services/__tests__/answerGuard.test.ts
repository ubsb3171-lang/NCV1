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
    ['[interrupted]', 'interrupted'],
    ['[Interrupted by the user.]', 'interrupted with trailing period'],
    ['[interrupted  by   the   user!]', 'interrupted with extra spaces and bang'],
    ['[interrupted by the user…]', 'interrupted with ellipsis'],
    ['[interrupted by the user]', 'interrupted by the user'],
    ['(cut off)', 'cut off'],
    ['[cut_off]', 'cut_off'],
    ['<overheard, not addressed to you>', 'overheard'],
    ['[overheard — not addressed to you]', 'overheard em dash'],
    ['[overheard – not addressed to you]', 'overheard en dash'],
    ['[overheard - not addressed to you]', 'overheard hyphen'],
    ['[overheard: not addressed to you]', 'overheard colon'],
    ['[noise]', 'noise'],
    ['(music)', 'music'],
    ['<silence>', 'silence'],
    ['[inaudible]', 'inaudible'],
    ['[laughs]', 'laughs'],
    ['[laughter]', 'laughter'],
    ['(applause)', 'applause'],
    ['[sound of laughter]', 'sound of laughter'],
    ['[sounds of applause!]', 'sounds of applause'],
    ['(sound of music)', 'sound of music'],
    ['[system: no access]', 'system: no access'],
    ['(user: please confirm)', 'user: please confirm'],
    ['<assistant: final answer>', 'assistant: final answer'],
    ['[nova: speaking]', 'nova: speaking'],
  ])('removes full marker segment %s wherever it appears', (segment) => {
    expect(run([`Before ${segment} after`])).toBe('Before after');
  });

  it('matches the K1 reviewer probes and multi-chunk splits', () => {
    expect(run(['Hello [Interrupted by the user.] world'])).toBe('Hello world');
    expect(run(['Hello [Inter', 'rupted by ', 'the user.]', ' world'])).toBe('Hello world');
    expect(run(['[overheard — not addressed to you] hi'])).toBe('hi');
    expect(run(['[over', 'heard — not', ' addressed to you] ', 'hi'])).toBe('hi');
    expect(run(['[overheard: not addressed to you] hi'])).toBe('hi');
    expect(run(['[overheard:', ' not addressed', ' to you] hi'])).toBe('hi');
    expect(run(['Sure [sound of laughter] OK'])).toBe('Sure OK');
    expect(run(['Sure [sound ', 'of ', 'laughter] OK'])).toBe('Sure OK');
  });

  it.each([
    'Open Settings (operating system level) and restart.',
    'Use the [user] field to log in.',
    'Call Nova (assistant) now',
    'လက်ရှိ (system) သုံးပါ',
    'Read array[0] and call f(x) next.',
    'The [sound of rain] and [sounds of traffic] stay.',
  ])('preserves legitimate words in bracketed segments: %s', (answer) => {
    expect(run([answer])).toBe(answer);
  });

  it('removes meta segments split across stream chunks and different casing', () => {
    expect(run(['Before [Inter', 'rupted by ', 'the user] after'])).toBe('Before after');
    expect(run(['[overheard, not ', 'addressed to you] Hello.'])).toBe('Hello.');
  });

  it('preserves a system-settings segment beside a music marker', () => {
    expect(run(['The tool (system settings) has a [music] tab.'])).toBe(
      'The tool (system settings) has a tab.',
    );
  });

  it('preserves ordinary bracketed content and link labels', () => {
    expect(run(['Values [1, 2, 3]; မြန်မာစာ [မှတ်စု] and [guide](https://example.test).'])).toBe(
      'Values [1, 2, 3]; မြန်မာစာ [မှတ်စု] and [guide](https://example.test).',
    );
  });
});
