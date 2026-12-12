import { describe, expect, it } from 'vitest';
import {
  actionOnSpeechStart,
  concatPcm,
  heardText,
  mergeTranscripts,
  shouldFeedVad,
  trimTrailingSilence,
} from '../callFlow';

describe('callFlow', () => {
  it('maps the phase to a speech-start action', () => {
    expect(actionOnSpeechStart('transcribing')).toBe('merge-audio');
    expect(actionOnSpeechStart('thinking')).toBe('merge-text');
    for (const p of ['idle', 'connecting', 'listening', 'speaking', 'error'] as const) {
      expect(actionOnSpeechStart(p)).toBe('ignore');
    }
  });

  it('feeds the detector while Nova speaks only when barge-in is on', () => {
    expect(shouldFeedVad('speaking', false)).toBe(false);
    expect(shouldFeedVad('speaking', true)).toBe(true);
    expect(shouldFeedVad('listening', false)).toBe(true);
    expect(shouldFeedVad('thinking', false)).toBe(true);
    expect(shouldFeedVad('idle', true)).toBe(false);
    expect(shouldFeedVad('error', true)).toBe(false);
  });

  it('merges transcripts without empty gaps', () => {
    expect(mergeTranscripts(' one ', 'two ')).toBe('one two');
    expect(mergeTranscripts('', 'two')).toBe('two');
    expect(mergeTranscripts('one', '  ')).toBe('one');
  });

  it('concatenates PCM with a silent gap and refuses to exceed the limit', () => {
    const a = new Float32Array([1, 1]);
    const b = new Float32Array([2, 2]);
    const out = concatPcm(a, b, 1000, 3)!; // 3 ms gap at 1 kHz = 3 samples
    expect(Array.from(out)).toEqual([1, 1, 0, 0, 0, 2, 2]);
    expect(concatPcm(new Float32Array(10), new Float32Array(10), 1, 0, 5)).toBeNull();
  });

  it('keeps only 200 ms of trailing silence', () => {
    const pcm = new Float32Array(1000);
    pcm.fill(0.2, 0, 100);
    pcm.fill(0, 100);
    expect(trimTrailingSilence(pcm, 1000).length).toBe(300);
  });

  it('trims the first utterance before merging', () => {
    const first = new Float32Array(1000);
    first.fill(0.2, 0, 100);
    const second = new Float32Array(100).fill(0.2);
    const out = concatPcm(first, second, 1000, 150)!;
    expect(out.length).toBe(550);
  });

  it('heardText joins started sentences', () => {
    expect(heardText(['Hello. ', 'How are you?'])).toBe('Hello. How are you?');
    expect(heardText([])).toBe('');
  });
});
