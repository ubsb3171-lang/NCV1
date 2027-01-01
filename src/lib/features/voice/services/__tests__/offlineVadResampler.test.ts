import { describe, expect, it } from 'vitest';
import { resamplePcm } from '../audioResampler';

describe('SLR80 48-to-16 kHz resampling', () => {
  it('area-averages each three-sample interval and has a stable output length', () => {
    const input = new Float32Array([0, 0.3, 0.6, 0.9, 0.6, 0.3]);
    expect(resamplePcm(input, 48_000, 16_000)).toEqual(new Float32Array([0.3, 0.6]));
    expect(resamplePcm(new Float32Array(10), 48_000, 16_000)).toHaveLength(3);
  });
});
