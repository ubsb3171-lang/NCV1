import { describe, expect, it } from 'vitest';
import {
  actionOnSpeechStart,
  cleanSttTranscript,
  concatPcm,
  heardText,
  isMeaningfulTranscript,
  isTranscriptEcho,
  isTranscriptEchoAgainstAnswer,
  mergeTranscripts,
  shouldFeedVad,
  shouldFinishShadowCapture,
  trimTrailingSilence,
} from '../callFlow';

describe('callFlow', () => {
  it('maps the phase to a speech-start action', () => {
    expect(actionOnSpeechStart('transcribing')).toBe('merge-audio');
    expect(actionOnSpeechStart('classifying')).toBe('merge-audio');
    expect(actionOnSpeechStart('thinking')).toBe('merge-text');
    for (const p of ['idle', 'connecting', 'listening', 'speaking', 'error'] as const) {
      expect(actionOnSpeechStart(p)).toBe('ignore');
    }
  });

  it('feeds the detector while Nova speaks only when barge-in is on', () => {
    expect(shouldFeedVad('speaking', false)).toBe(false);
    expect(shouldFeedVad('speaking', true)).toBe(true);
    expect(shouldFeedVad('listening', false)).toBe(true);
    expect(shouldFeedVad('classifying', false)).toBe(true);
    expect(shouldFeedVad('thinking', false)).toBe(true);
    expect(shouldFeedVad('idle', true)).toBe(false);
    expect(shouldFeedVad('error', true)).toBe(false);
  });

  it('routes an ended Nova turn through the open shadow stream', () => {
    expect(shouldFinishShadowCapture(true)).toBe(true);
    expect(shouldFinishShadowCapture(false)).toBe(false);
    expect(shouldFinishShadowCapture(false, true)).toBe(true);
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

  it('drops English and Burmese echoes without dropping short real replies', () => {
    const answers = [{ text: 'The weather is sunny today.', at: 100 }];
    expect(isTranscriptEcho('the weather is sunny today', answers, 200)).toBe(true);
    expect(
      isTranscriptEcho('ယနေ့ ရာသီဥတု ပူပါသည်', [{ text: 'ယနေ့ ရာသီဥတု ပူပါသည်', at: 100 }], 200),
    ).toBe(true);
    expect(isTranscriptEcho('ဟုတ်', answers, 200)).toBe(false);
  });

  it('detects partial echoes and ignores unrelated or expired speech', () => {
    const answers = [{ text: 'Please remember to call me tomorrow.', at: 100 }];
    expect(isTranscriptEcho('remember to call me tomorrow', answers, 200)).toBe(true);
    expect(isTranscriptEcho('What is for dinner?', answers, 200)).toBe(false);
    expect(isTranscriptEcho('Please remember to call me tomorrow.', answers, 12_000)).toBe(false);
  });

  it('keeps matching a long sentence for as long as it is still audible', () => {
    const text =
      'This is a rather long sentence that Nova is still speaking aloud to the user now.';
    const answers = [{ text, at: 100 }];
    // 5 s after it started: outside the base 3 s window, but the sentence is still playing.
    expect(isTranscriptEcho(text, answers, 5_100)).toBe(true);
    expect(isTranscriptEcho(text, answers, 30_000)).toBe(false);
  });

  it('compares smart transcripts with the whole current answer', () => {
    expect(
      isTranscriptEchoAgainstAnswer(
        'The weather is sunny today',
        'The weather is sunny today and tomorrow.',
      ),
    ).toBe(true);
    expect(isTranscriptEchoAgainstAnswer('ဟုတ်', 'ယနေ့ ရာသီဥတု ပူပါသည်')).toBe(false);
    expect(
      isTranscriptEchoAgainstAnswer(
        'ရာသီဥတု ပူပါသည်',
        'ယနေ့ ရာသီဥတု ပူပါသည်။ မနက်ဖြန် မိုးရွာမည်။',
        12,
        ['ယနေ့ ရာသီဥတု ပူပါသည်။ ', 'မနက်ဖြန် မိုးရွာမည်။'],
      ),
    ).toBe(true);
  });

  it('cleans non-speech STT markers and deduplicates repeated Burmese transcripts', () => {
    expect(cleanSttTranscript('[silence]')).toBe('');
    expect(cleanSttTranscript('  မင်္ဂလာပါ  [noise]  ')).toBe('မင်္ဂလာပါ');
    expect(isMeaningfulTranscript('...')).toBe(false);
    expect(isMeaningfulTranscript('ဟုတ်')).toBe(true);
    expect(mergeTranscripts('မင်္ဂလာပါ', 'မင်္ဂလာပါ')).toBe('မင်္ဂလာပါ');
    expect(mergeTranscripts('မင်္ဂလာ', 'မင်္ဂလာပါ ခင်ဗျာ')).toBe('မင်္ဂလာပါ ခင်ဗျာ');
  });
});
