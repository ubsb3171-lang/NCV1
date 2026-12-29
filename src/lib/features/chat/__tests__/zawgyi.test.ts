import { describe, expect, it } from 'vitest';
import { convertZawgyiLines } from '../zawgyi';

describe('convertZawgyiLines', () => {
  it('converts a confidently detected Zawgyi line to Unicode', () => {
    expect(convertZawgyiLines('မဂၤလာပါ')).toEqual({
      text: 'မင်္ဂလာပါ',
      changed: true,
    });
  });

  it('leaves Unicode and short ambiguous Myanmar text unchanged', () => {
    expect(convertZawgyiLines('မင်္ဂလာပါ')).toEqual({
      text: 'မင်္ဂလာပါ',
      changed: false,
    });
    expect(convertZawgyiLines('က')).toEqual({ text: 'က', changed: false });
  });

  it('converts only high-confidence Myanmar lines in mixed multi-line text', () => {
    expect(convertZawgyiLines('မဂၤလာပါ\nမင်္ဂလာပါ\nPlain text\nက')).toEqual({
      text: 'မင်္ဂလာပါ\nမင်္ဂလာပါ\nPlain text\nက',
      changed: true,
    });
  });

  it('preserves non-Myanmar text surrounding a converted Myanmar line', () => {
    expect(convertZawgyiLines('prefix မဂၤလာပါ suffix')).toEqual({
      text: 'prefix မင်္ဂလာပါ suffix',
      changed: true,
    });
  });

  it('leaves Unicode Shan and Mon text unchanged', () => {
    for (const text of ['ၵႃႈ', 'မန်ဘာသာ']) {
      expect(convertZawgyiLines(text)).toEqual({ text, changed: false });
    }
  });
});
