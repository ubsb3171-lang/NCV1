import { describe, expect, it } from 'vitest';
import { matchesHardStop } from '../hardStop';

describe('matchesHardStop', () => {
  it('matches Burmese and English patterns', () => {
    expect(matchesHardStop('ရပ်လိုက်')).toBe(true);
    expect(matchesHardStop('Nova stop')).toBe(true);
    expect(matchesHardStop('wait')).toBe(true);
    expect(matchesHardStop('keep talking')).toBe(false);
  });

  it.each([
    ['Nova, what is the weather', false],
    ['ရပ်ပါ', true],
    ['ခဏစောင့်', true],
    ['stop, I want another one', true],
    ['stop talking', true],
    ['stop it', true],
    ['hold on', true],
    ['wait a second', true],
    ['please stop talking', true],
    ["I can't wait.", false],
    ['I told Nova.', false],
    ['please stop', true],
    ['Nova, stop', true],
    ['Nova, what is the weather', false],
    ['stop', true],
    ['stop.', true],
    ['stop, I want another one', true],
    ['please stop', true],
    ['Nova stop', true],
    ['Nova, stop', true],
    ['Nova, wait', true],
    ['Nova, what is the weather', false],
    ['I cannot stop.', false],
    ['I told Nova.', false],
    ["I can't wait.", false],
    ['waiting for Nova', false],
    ['ရပ်', true],
    ['ရပ်လိုက်', true],
    ['ရပ်ပါ', true],
    ['ခဏ', true],
    ['ခဏစောင့်', true],
    ['Nova ရပ်', true],
    ['Nova, ရပ်ပါ', true],
    ['Nova, ရပ်လိုက်', true],
    ['ရပ်ပါဦး', true],
    ['ရပ်လိုက်ပါ', true],
    ['ခဏစောင့်ပါဦး', true],
    ['Nova, weather', false],
  ])('classifies %s', (text, expected) => {
    expect(matchesHardStop(text)).toBe(expected);
  });
});
