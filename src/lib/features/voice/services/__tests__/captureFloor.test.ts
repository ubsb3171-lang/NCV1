import { describe, expect, it } from 'vitest';
import { CaptureFloor, percentileDb, rmsDbFromSamples } from '../captureFloor';

function jitter(seed: number, levelDb: number): number {
  let x = seed >>> 0;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  return levelDb + (((x >>> 0) / 0xffffffff) * 3 - 1.5);
}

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
      autoMode: false,
      hysteresisDb: 3,
      holdMs: 180,
      calibrationMs: 0,
      snrThresholdDb: 0,
    });
    floor.setManualThresholdDb(-40);
    for (let i = 0; i < 500; i += 1) floor.step(-60, 100 + i * 32, 0.1);
    expect(floor.step(-50, 16_100).eligible).toBe(false);
    expect(floor.step(-30, 16_132).eligible).toBe(true);
    expect(floor.step(-50, 16_140).eligible).toBe(true);
    expect(floor.step(-50, 16_321).eligible).toBe(false);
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

  it('supports adaptive, calibrated, and manual threshold modes', () => {
    const adaptive = new CaptureFloor({ autoMode: true, noiseMarginDb: 8 });
    expect(adaptive.getEffectiveThresholdDb()).toBe(-50);
    adaptive.setRangeFloorDb(null);

    const calibrated = new CaptureFloor({ autoMode: false, noiseMarginDb: 8 });
    calibrated.setRangeFloorDb(-35);
    calibrated.setManualThresholdDb(-45);
    expect(calibrated.getEffectiveThresholdDb()).toBe(-35);

    const manual = new CaptureFloor({ autoMode: false });
    manual.setRangeFloorDb(null);
    manual.setManualThresholdDb(-42);
    expect(manual.getEffectiveThresholdDb()).toBe(-42);
  });

  it('applies manual and calibrated thresholds without waiting for noise-floor calibration', () => {
    const manual = new CaptureFloor({ autoMode: false });
    manual.setManualThresholdDb(-34);
    expect(manual.getEffectiveThresholdDb()).toBe(-34);

    const calibrated = new CaptureFloor({ autoMode: false });
    calibrated.setRangeFloorDb(-38);
    expect(calibrated.getEffectiveThresholdDb()).toBe(-38);
  });

  it('holds a calibrated floor through the noise warm-up period', () => {
    const floor = new CaptureFloor({ autoMode: false });
    floor.setRangeFloorDb(-55);
    floor.setAgcEnabled(false);
    expect(floor.getEffectiveThresholdDb()).toBe(-55);
    for (let i = 0; i < 44; i += 1) floor.step(-40, i * 32, 0.1);
    expect(floor.getEffectiveThresholdDb()).toBe(-55);
  });

  it('does not accumulate slew time while the automatic floor stays in its dead band', () => {
    const floor = new CaptureFloor({ autoMode: true, noiseMarginDb: 8 });
    let now = 0;
    for (let i = 0; i < 300; i += 1, now += 32) floor.step(-60, now, 0.1);
    for (let i = 0; i < 250; i += 1, now += 32) floor.step(-60.5, now, 0.1);

    let largestStep = 0;
    for (let i = 0; i < 500; i += 1, now += 32) {
      const before = floor.getEffectiveThresholdDb();
      floor.step(-40, now, 0.1);
      largestStep = Math.max(largestStep, floor.getEffectiveThresholdDb() - before);
    }

    expect(largestStep).toBeLessThanOrEqual(0.11);
  });

  it('keeps a smoothing dead band and applies slew limits', () => {
    const floor = new CaptureFloor({ thresholdDb: -50, autoMode: true });
    for (let i = 0; i < 500; i += 1) floor.step(jitter(i, -60), i * 32, 0.1);
    const before = floor.getEffectiveThresholdDb();
    floor.step(jitter(501, -60.25), 16_000, 0.1);
    expect(Math.abs(floor.getEffectiveThresholdDb() - before)).toBeLessThanOrEqual(0.5);

    const rising = new CaptureFloor({ thresholdDb: -50, autoMode: true });
    rising.setRangeFloorDb(null);
    for (let i = 0; i < 500; i += 1) rising.step(jitter(i, -50), i * 32, 0.1);
    const riseStart = rising.getEffectiveThresholdDb();
    rising.step(jitter(501, -30), 16_032, 0.1);
    expect(rising.getEffectiveThresholdDb() - riseStart).toBeLessThanOrEqual(3.05);
  });
});
