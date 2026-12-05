import { describe, expect, it } from 'vitest';
import { VoiceActivityDetector } from '../voiceActivity';

const frame = (value: number, length = 100) => new Float32Array(length).fill(value);

describe('VoiceActivityDetector', () => {
  it('emits one utterance after speech is followed by enough silence', () => {
    const detector = new VoiceActivityDetector(1000, {
      silenceMs: 200,
      minSpeechMs: 200,
      preRollMs: 100,
    });

    expect(detector.push(frame(0.1))).toBeNull();
    expect(detector.push(frame(0.1))).toBeNull();
    expect(detector.push(frame(0))).toBeNull();
    const utterance = detector.push(frame(0));

    expect(utterance).toHaveLength(400);
    expect(utterance?.[100]).toBeCloseTo(0.1);
    expect(utterance?.[199]).toBeCloseTo(0.1);
    expect(utterance?.[200]).toBe(0);
  });

  it('ignores brief noise below the minimum speech duration', () => {
    const detector = new VoiceActivityDetector(1000, {
      silenceMs: 100,
      minSpeechMs: 200,
      preRollMs: 0,
    });

    detector.push(frame(0.1));
    expect(detector.push(frame(0))).toBeNull();
  });

  it('splits speech at the maximum utterance length', () => {
    const detector = new VoiceActivityDetector(1000, {
      maxUtteranceMs: 300,
      minSpeechMs: 100,
      silenceMs: 1000,
      preRollMs: 0,
    });

    detector.push(frame(0.1));
    detector.push(frame(0.1));
    expect(detector.push(frame(0.1))).toHaveLength(300);
  });
});
