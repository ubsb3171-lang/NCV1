import { describe, expect, it } from 'vitest';
import {
  isConfidentSmartClassification,
  parseSmartClassification,
  resolveClassification,
} from '../smartClassification';

const response = (decision: string, confidence: number) =>
  JSON.stringify({ decision, confidence, reason: 'classification reason', transcript: 'rewritten' });

describe('smartClassification', () => {
  it.each(['ANSWER', 'STORE', 'IGNORE'] as const)('parses %s and preserves recognized speech', (decision) => {
    expect(parseSmartClassification(response(decision, 0.9), 'original words')).toEqual({
      decision,
      confidence: 0.9,
      reason: 'classification reason',
      transcript: 'original words',
    });
  });

  it('rejects malformed, incomplete, out-of-range, and unknown classifications', () => {
    expect(parseSmartClassification('{"decision":"ANSWER"')).toBeNull();
    expect(parseSmartClassification('not json')).toBeNull();
    expect(
      parseSmartClassification('{"decision":"ANSWER","reason":"missing confidence","transcript":"x"}'),
    ).toBeNull();
    expect(parseSmartClassification(response('ANSWER', -0.01))).toBeNull();
    expect(parseSmartClassification(response('ANSWER', 1.01))).toBeNull();
    expect(parseSmartClassification(response('MAYBE', 0.9))).toBeNull();
  });

  it('keeps empty recognized transcripts empty for callers to reject safely', () => {
    expect(parseSmartClassification(response('STORE', 0.9), '')?.transcript).toBe('');
  });

  it('uses the 0.65 confidence threshold', () => {
    expect(
      isConfidentSmartClassification({
        decision: 'ANSWER',
        confidence: 0.649,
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

  describe('idle decision resolution', () => {
    it('answers ANSWER at any valid confidence', () => {
      expect(resolveClassification(response('ANSWER', 0.01), 'question', 'idle')).toMatchObject({
        action: 'ANSWER',
        usedFallback: false,
      });
    });

    it.each([
      ['STORE', 0.65, 'STORE'],
      ['IGNORE', 0.65, 'IGNORE'],
      ['STORE', 0.649, 'ANSWER'],
      ['IGNORE', 0.649, 'ANSWER'],
    ] as const)('%s at %s resolves to %s', (decision, confidence, action) => {
      expect(resolveClassification(response(decision, confidence), 'speech', 'idle').action).toBe(
        action,
      );
    });

    it.each([
      ['', undefined],
      ['broken JSON', undefined],
      ['', 'Classifier timed out.'],
      ['', 'API request failed.'],
    ])('fails open for malformed output or errors (%s, %s)', (buffer, error) => {
      const result = resolveClassification(buffer, 'recognized speech', 'idle', error);
      expect(result).toMatchObject({
        action: 'ANSWER',
        decision: null,
        transcript: 'recognized speech',
        usedFallback: true,
      });
      expect(result.confidence).toBeUndefined();
    });
  });

  describe('speaking decision resolution', () => {
    it.each([
      ['ANSWER', 0.65, 'ANSWER'],
      ['STORE', 0.65, 'STORE'],
      ['IGNORE', 0.65, 'IGNORE'],
      ['ANSWER', 0.649, 'STORE'],
      ['STORE', 0.649, 'STORE'],
      ['IGNORE', 0.649, 'STORE'],
    ] as const)('%s at %s resolves to %s', (decision, confidence, action) => {
      expect(
        resolveClassification(response(decision, confidence), 'recognized speech', 'speaking')
          .action,
      ).toBe(action);
    });

    it.each([
      ['', undefined],
      ['not json', undefined],
      ['', 'Classifier timed out.'],
      ['', 'API request failed.'],
    ])('preserves speech on malformed output or errors (%s, %s)', (buffer, error) => {
      const result = resolveClassification(buffer, 'recognized speech', 'speaking', error);
      expect(result).toMatchObject({
        action: 'STORE',
        decision: null,
        transcript: 'recognized speech',
        usedFallback: true,
      });
      expect(result.confidence).toBeUndefined();
    });
  });
});
