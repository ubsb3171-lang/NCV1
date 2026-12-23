import { describe, expect, it } from 'vitest';
import {
  CaptureGate,
  computeFloorFromCalibration,
  framePower,
  percentile,
  powerToDb,
} from '../captureGate';

describe('captureGate primitives', () => {
  it('converts frame power to dBFS', () => {
    expect(framePower([1, 1])).toBe(1);
    expect(powerToDb(1)).toBe(0);
    expect(powerToDb(0)).toBe(-120);
  });

  it('uses linear interpolation for percentiles', () => {
    expect(percentile([0, 10], 0.5)).toBe(5);
    expect(percentile([0, 10, 20], 0.25)).toBe(5);
  });
});

describe('CaptureGate', () => {
  it('uses the rolling mean power of up to four frames', () => {
    const gate = new CaptureGate();
    gate.update(1, null);
    const update = gate.update(0, null);
    expect(update.open).toBe(true);
    expect(update.windowDb).toBeCloseTo(10 * Math.log10(0.5));
  });

  it('is always open with a null floor while continuing to measure level', () => {
    const gate = new CaptureGate();
    expect(gate.update(0.01, null)).toMatchObject({ open: true });
    expect(gate.update(0.02, null).windowDb).toBeGreaterThan(-20);
  });

  it('closes only after ten consecutive frames below floor minus 3 dB', () => {
    const gate = new CaptureGate();
    for (let i = 0; i < 4; i += 1) gate.update(1, -10);
    for (let i = 0; i < 12; i += 1) expect(gate.update(0.01, -10).open).toBe(true);
    expect(gate.update(0.01, -10).open).toBe(false);
  });

  it('resets the close timer when level returns to the hysteresis band', () => {
    const gate = new CaptureGate();
    for (let i = 0; i < 4; i += 1) gate.update(1, -10);
    for (let i = 0; i < 5; i += 1) gate.update(0.001, -10);
    gate.update(0.1, -10);
    expect(gate.update(0.1, -10).open).toBe(true);
    for (let i = 0; i < 11; i += 1) expect(gate.update(0.001, -10).open).toBe(true);
    expect(gate.update(0.001, -10).open).toBe(false);
  });
});

describe('computeFloorFromCalibration', () => {
  it('rejects calibration with fewer than 25 voiced windows', () => {
    expect(computeFloorFromCalibration([-60], Array(24).fill(-30))).toEqual({
      ok: false,
      reason: 'no-speech',
    });
  });

  it('derives floor from voiced p10 and reports noise and speech levels', () => {
    const result = computeFloorFromCalibration(
      Array(20).fill(-65),
      Array.from({ length: 30 }, (_, index) => -35 + index / 10),
    );
    expect(result.ok).toBe(true);
    expect(result.floorDb).toBe(-38);
    expect(result.ambientDb).toBe(-65);
    expect(result.voicedP10Db).toBeCloseTo(-34.71);
    expect(result.voicedMedianDb).toBeCloseTo(-33.55);
  });

  it('uses the ambient margin and warns when speech is too close to the noise floor', () => {
    const result = computeFloorFromCalibration(Array(20).fill(-50), Array(30).fill(-40));
    expect(result.floorDb).toBe(-41);
    expect(result.reason).toBe('too-noisy');
  });

  it('classifies voiced windows relative to ambient plus 10 dB', () => {
    const result = computeFloorFromCalibration(Array(20).fill(-60), [
      ...Array(24).fill(-51),
      ...Array(25).fill(-50),
    ]);
    expect(result.ok).toBe(true);
    expect(result.voicedP10Db).toBe(-50);
    expect(result.reason).toBe('too-noisy');
  });

  it('clamps the calibrated floor to the supported range', () => {
    const low = computeFloorFromCalibration(Array(20).fill(-90), Array(30).fill(-75));
    const high = computeFloorFromCalibration(Array(20).fill(-30), Array(30).fill(-2));
    expect(low.floorDb).toBe(-70);
    expect(high.floorDb).toBe(-10);
  });
});
