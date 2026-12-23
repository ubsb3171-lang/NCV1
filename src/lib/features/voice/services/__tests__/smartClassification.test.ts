import { describe, expect, it } from 'vitest';
import {
  isConfidentSmartClassification,
  parseSmartClassification,
  resolveSmartClassification,
} from '../smartClassification';

describe('smartClassification', () => {
  it('parses a complete classification object', () => {
    expect(
      parseSmartClassification(
        '{"decision":"ANSWER","confidence":0.95,"reason":"Direct request","transcript":"Stop"}',
      ),
    ).toEqual({
      decision: 'ANSWER',
      confidence: 0.95,
      reason: 'Direct request',
      transcript: 'Stop',
    });
  });

  it('rejects partial or malformed output', () => {
    expect(parseSmartClassification('{"decision":"ANSWER"')).toBeNull();
    expect(parseSmartClassification('not json')).toBeNull();
  });

  it('uses a safe confidence threshold', () => {
    expect(
      isConfidentSmartClassification({
        decision: 'ANSWER',
        confidence: 0.64,
        reason: '',
        transcript: '',
      }),
    ).toBe(false);
    expect(
      isConfidentSmartClassification({
        decision: 'ANSWER',
        confidence: 0.65,
        reason: '',
        transcript: '',
      }),
    ).toBe(true);
  });

  it('falls back safely to IGNORE on low confidence, malformed output, or Burmese speech', () => {
    expect(
      resolveSmartClassification(
        '{"decision":"ANSWER","confidence":0.4,"reason":"Unclear","transcript":"ဟုတ်"}',
        'ဟုတ်',
      ),
    ).toMatchObject({
      effectiveDecision: 'IGNORE',
      confident: false,
    });

    expect(
      resolveSmartClassification('broken-json', 'နိုဗာ ဒီနေ့ ရာသီဥတု ဘယ်လိုလဲ', 'Timeout'),
    ).toMatchObject({
      decision: 'IGNORE',
      effectiveDecision: 'IGNORE',
      reason: 'Timeout',
      transcript: 'နိုဗာ ဒီနေ့ ရာသီဥတု ဘယ်လိုလဲ',
    });
  });
});
