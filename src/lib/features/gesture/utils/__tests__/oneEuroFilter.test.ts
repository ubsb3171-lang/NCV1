import { describe, expect, it } from 'vitest';
import { GESTURE_CONFIG } from '../../config/gestureConfig';
import { OneEuroFilter } from '../oneEuroFilter';

describe('OneEuroFilter characterization', () => {
  const { minCutoff, beta, derivativeCutoff } = GESTURE_CONFIG.cursor.smoothing;

  it('passes the first sample through unchanged', () => {
    const filter = new OneEuroFilter(minCutoff, beta, derivativeCutoff);

    expect(filter.filter(0.73, 1234)).toBe(0.73);
  });

  it('keeps constant input constant', () => {
    const filter = new OneEuroFilter(minCutoff, beta, derivativeCutoff);

    expect(filter.filter(12, 0)).toBe(12);
    expect(filter.filter(12, 100)).toBe(12);
    expect(filter.filter(12, 350)).toBe(12);
    expect(filter.filter(12, 1000)).toBe(12);
  });

  it('smooths a step and converges toward the new value', () => {
    const filter = new OneEuroFilter(minCutoff, beta, derivativeCutoff);
    const first = filter.filter(0, 0);
    const step1 = filter.filter(10, 100);
    const step2 = filter.filter(10, 200);
    const step3 = filter.filter(10, 500);

    expect(first).toBe(0);
    expect(step1).toBeGreaterThan(first);
    expect(step1).toBeLessThan(10);
    expect(step2).toBeGreaterThan(step1);
    expect(step2).toBeLessThan(10);
    expect(step3).toBeGreaterThan(step2);
    expect(step3).toBeLessThan(10);
  });

  it('uses each irregular positive time interval in the smoothing calculation', () => {
    const filter = new OneEuroFilter(1, 0, 1);
    const first = filter.filter(0, 1000);
    const shortInterval = filter.filter(10, 1100);
    const longInterval = filter.filter(10, 1600);
    const alpha = (dt: number) => (2 * Math.PI * dt) / (1 + 2 * Math.PI * dt);

    expect(first).toBe(0);
    expect(shortInterval).toBeCloseTo(10 * alpha(0.1));
    expect(longInterval).toBeCloseTo(shortInterval + alpha(0.5) * (10 - shortInterval));
    expect(longInterval).toBeGreaterThan(shortInterval);
  });

  it('starts fresh after reset', () => {
    const filter = new OneEuroFilter(minCutoff, beta, derivativeCutoff);
    filter.filter(0, 0);
    filter.filter(10, 100);

    filter.reset();

    expect(filter.filter(7, 1000)).toBe(7);
  });
});
