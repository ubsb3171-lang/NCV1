import { describe, expect, it } from 'vitest';
import { CaptureFloor, percentileDb, rmsDbFromSamples } from '../captureFloor';

describe('CaptureFloor', () => {
  it('measures RMS in dBFS and percentiles', () => {
    expect(rmsDbFromSamples([0, 0])).toBe(-120);
    expect(rmsDbFromSamples([1, 1])).toBeCloseTo(0, 5);
    expect(percentileDb([-60, -40, -20], 0.1)).toBe(-60);
    expect(percentileDb([-60, -40, -20], 0.5)).toBe(-40);
  });

  it('opens the gate above the threshold and holds it briefly below', () => {
    const floor = new CaptureFloor({
      thresholdDb: -40,
      hysteresisDb: 3,
      holdMs: 180,
      calibrationMs: 0,
      snrThresholdDb: 0,
    });
    expect(floor.step(-50, 100).eligible).toBe(false);
    expect(floor.step(-30, 132).eligible).toBe(true);
    expect(floor.step(-50, 140).eligible).toBe(true);
    expect(floor.step(-50, 321).eligible).toBe(false);
  });

  it('tracks voiced median and p10', () => {
    const floor = new CaptureFloor({ calibrationMs: 0, snrThresholdDb: 0 });
    for (const db of [-40, -30, -20, -25, -35]) floor.step(db, 1000, 1);
    expect(floor.getVoicedMedianDb()).toBe(-30);
    expect(floor.getVoicedP10Db()).toBe(-40);
  });

  it('invalidates calibration when AGC changes', () => {
    const floor = new CaptureFloor({ agcEnabled: true });
    floor.step(-50, 100);
    floor.step(-50, 2_000);
    floor.setAgcEnabled(false);
    expect(floor.getSnapshot().calibrated).toBe(false);
  });
});
