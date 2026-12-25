import { describe, expect, it } from 'vitest';
import { NoiseTracker } from '../noiseTracker';

function jitter(seed: number, levelDb: number): number {
  let x = seed >>> 0;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  const unit = (x >>> 0) / 0xffffffff;
  return levelDb + (unit * 3 - 1.5);
}

describe('NoiseTracker', () => {
  it('tracks a fan rise and follows a quiet-room fall', () => {
    const tracker = new NoiseTracker();
    let now = 0;
    for (let i = 0; i < 300; i += 1, now += 32) {
      tracker.observe(jitter(i, -62), now, 0.1, false);
    }
    for (let i = 300; i < 900; i += 1, now += 32) {
      tracker.observe(jitter(i, -48), now, 0.1, false);
    }
    expect(tracker.getNoiseDb()).toBeGreaterThanOrEqual(-50);
    expect(tracker.getNoiseDb()).toBeLessThanOrEqual(-46);

    for (let i = 900; i < 1100; i += 1, now += 32) {
      tracker.observe(jitter(i, -65), now, 0.1, false);
    }
    expect(tracker.getNoiseDb()).toBeGreaterThanOrEqual(-68);
    expect(tracker.getNoiseDb()).toBeLessThanOrEqual(-62);
  });

  it('does not learn frozen TTS echo', () => {
    const tracker = new NoiseTracker();
    let now = 0;
    for (let i = 0; i < 300; i += 1, now += 32) tracker.observe(-62, now, 0.1, false);
    const before = tracker.getNoiseDb();
    for (let i = 0; i < 313; i += 1, now += 32) tracker.observe(-38, now, 0.9, true);
    expect(Math.abs(tracker.getNoiseDb() - before)).toBeLessThan(0.5);
  });

  it('does not raise for speech and limits rise without VAD', () => {
    const speechTracker = new NoiseTracker();
    let now = 0;
    for (let i = 0; i < 625; i += 1, now += 32) {
      speechTracker.observe(i < 94 ? -25 : -45, now, 0.9, false);
    }
    expect(speechTracker.getNoiseDb()).toBeLessThan(-49);

    const tracker = new NoiseTracker();
    now = 0;
    for (let i = 0; i < 313; i += 1, now += 32) tracker.observe(-50, now, null, false);
    const before = tracker.getNoiseDb();
    for (let i = 0; i < 313; i += 1, now += 32) tracker.observe(-30, now, null, false);
    expect(tracker.getNoiseDb() - before).toBeLessThanOrEqual(10.5);
  });

  it('does not learn speech energy during word gaps', () => {
    const tracker = new NoiseTracker();
    let now = 0;
    for (let i = 0; i < 100; i += 1, now += 32) {
      tracker.observe(-62, now, 0.1, false);
    }
    const baseline = tracker.getNoiseDb();
    for (let i = 0; i < 800; i += 1, now += 32) {
      const inWord = i % 10 < 7;
      tracker.observe(inWord ? -30 : -38, now, inWord ? 0.95 : 0.3, false);
    }
    expect(tracker.getNoiseDb() - baseline).toBeLessThan(2);
  });

  it('keeps the speech hangover active for 1.5 seconds after the last voiced frame', () => {
    const tracker = new NoiseTracker();
    let now = 0;
    for (let i = 0; i < 200; i += 1, now += 32) tracker.observe(-30, now, 0.95, false);
    const baseline = tracker.getNoiseDb();
    for (let i = 0; i < 40; i += 1, now += 32) tracker.observe(-38, now, 0.3, false);
    expect(tracker.getNoiseDb()).toBe(baseline);
  });

  it('ignores digital silence and NaN without dropping below -90 dB', () => {
    const tracker = new NoiseTracker();
    for (let i = 0; i < 200; i += 1)
      tracker.observe(i % 2 ? -120 : Number.NaN, i * 32, null, false);
    expect(tracker.getNoiseDb()).toBeGreaterThanOrEqual(-90);
    expect(Number.isFinite(tracker.getNoiseDb())).toBe(true);
  });
});
