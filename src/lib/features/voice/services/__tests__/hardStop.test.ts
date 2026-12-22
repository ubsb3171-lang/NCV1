import { describe, expect, it } from 'vitest';
import { matchesHardStop, parseHardStop } from '../hardStop';

describe('matchesHardStop', () => {
  it.each([
    // commands addressed to Nova
    ['stop', true],
    ['stop.', true],
    ['Stop!', true],
    ['please stop', true],
    ['stop please', true],
    ['Nova stop', true],
    ['Nova, stop', true],
    ['Nova, wait', true],
    ['wait', true],
    ['wait a second', true],
    ['hold on', true],
    ['one moment', true],
    ['stop talking', true],
    ['stop it', true],
    ['be quiet', true],
    ['stop, I want another one', true],
    ['ရပ်', true],
    ['ရပ်လိုက်', true],
    ['ရပ်ပါ', true],
    ['ရပ်ပါဦး', true],
    ['ရပ်လိုက်ပါ', true],
    ['ခဏ', true],
    ['ခဏစောင့်', true],
    ['ခဏစောင့်ပါဦး', true],
    ['Nova ရပ်', true],
    ['Nova, ရပ်ပါ', true],
    ['နိုဝါ ရပ်လိုက်', true],
    ['ရပ်ပါ ငါမေးမယ်', true],
    // not commands
    ['keep talking', false],
    ['Nova, what is the weather', false],
    ['Nova, weather', false],
    ["I can't wait.", false],
    ['I cannot stop.', false],
    ['I told Nova.', false],
    ['waiting for Nova', false],
    ['the bus stop is near', false],
    ['please continue', false],
    ['ဆက်ပြော', false],
    ['', false],
  ])('classifies %j as %s', (text, expected) => {
    expect(matchesHardStop(text)).toBe(expected);
  });
});

describe('parseHardStop remainder', () => {
  it('returns nothing after a pure command', () => {
    expect(parseHardStop('stop')).toEqual({ matched: true, remainder: '' });
    expect(parseHardStop('Nova, stop.')).toEqual({ matched: true, remainder: '' });
    expect(parseHardStop('ရပ်ပါဦး။')).toEqual({ matched: true, remainder: '' });
  });

  it('returns what the user said after the command', () => {
    expect(parseHardStop('stop, I want another one')).toEqual({
      matched: true,
      remainder: 'I want another one',
    });
    expect(parseHardStop('Nova, wait. What time is it?')).toEqual({
      matched: true,
      remainder: 'What time is it?',
    });
    expect(parseHardStop('ရပ်ပါ ငါမေးမယ်')).toEqual({ matched: true, remainder: 'ငါမေးမယ်' });
  });

  it('is not a match when the command is not at the start', () => {
    expect(parseHardStop('I will stop')).toEqual({ matched: false, remainder: '' });
  });
});
