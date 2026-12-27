import { describe, expect, it } from 'vitest';
import { EchoFloor, rmsDbFromAudioLevel } from '../echoFloor';

describe('EchoFloor', () => {
  it('rejects steady echo and accepts voice above the floor', () => {
    const floor = new EchoFloor({ marginDb: 8, absoluteMinDb: -45 });
    floor.startTurn(0, -50);
    for (let i = 0; i < 20; i++) floor.observe(-50, i * 32, false);
    expect(floor.isAboveFloor(-50, 640)).toBe(false);
    expect(floor.isAboveFloor(-40, 640)).toBe(true);
  });

  it('adapts after Nova gets louder', () => {
    const floor = new EchoFloor({ marginDb: 8, absoluteMinDb: -45 });
    floor.startTurn(0, -50);
    for (let i = 0; i < 20; i++) floor.observe(-35, i * 32, false);
    expect(floor.isAboveFloor(-35, 640)).toBe(false);
    expect(floor.isAboveFloor(-27, 640)).toBe(true);
  });

  it('does not pass while uncalibrated unless far above the minimum', () => {
    const floor = new EchoFloor({ absoluteMinDb: -45 });
    floor.startTurn(0, -50);
    expect(floor.isAboveFloor(-40, 100)).toBe(false);
    expect(floor.isAboveFloor(-20, 100)).toBe(true);
  });

  it('adapts when Nova gets louder and quieter', () => {
    const floor = new EchoFloor({ marginDb: 8, absoluteMinDb: -45 });
    floor.startTurn(0, -50);
    for (let i = 0; i < 20; i++) floor.observe(-35, i * 32, false);
    expect(floor.isAboveFloor(-35, 640)).toBe(false);
    expect(floor.isAboveFloor(-27, 640)).toBe(true);
    for (let i = 20; i < 320; i++) floor.observe(-50, i * 32, false);
    expect(floor.isAboveFloor(-41.9, 10240)).toBe(true);
  });

  it('preserves history across sentence starts', () => {
    const floor = new EchoFloor({ marginDb: 8, absoluteMinDb: -45 });
    floor.startTurn(0, -50);
    for (let i = 0; i < 20; i++) floor.observe(-34, i * 32, false);
    floor.startTurn(700, -50);
    expect(floor.isAboveFloor(-34, 700)).toBe(false);
  });

  it('rejects steady loud echo after calibration', () => {
    const floor = new EchoFloor({ marginDb: 8, absoluteMinDb: -45 });
    floor.startTurn(0, -50);
    for (let i = 0; i < 40; i++) floor.observe(-22, i * 32, false);
    expect(floor.isAboveFloor(-22, 1300)).toBe(false);
  });

  it('does not let candidate frames raise the floor', () => {
    const floor = new EchoFloor({ marginDb: 8, absoluteMinDb: -45 });
    floor.startTurn(0, -50);
    for (let i = 0; i < 40; i++) floor.observe(-34, i * 32, true);
    for (let i = 40; i < 60; i++) floor.observe(-50, i * 32, false);
    expect(floor.isAboveFloor(-34, 2000)).toBe(true);
  });

  it('uses the display audio level scale for the floor seed', () => {
    expect(rmsDbFromAudioLevel(1)).toBe(0);
    expect(rmsDbFromAudioLevel(0.1)).toBeCloseTo(-20, 5);
    expect(rmsDbFromAudioLevel(10 ** (-30 / 20))).toBeCloseTo(-30, 5);
    expect(rmsDbFromAudioLevel(0)).toBe(-120);
  });

  it('gates echo using TTS reference output level without blocking louder user speech', () => {
    const floor = new EchoFloor({ marginDb: 8, absoluteMinDb: -45, ttsCouplingDb: 26 });
    floor.startTurn(0, -50);
    for (let i = 0; i < 20; i++) floor.observe(-45, i * 32, false, -6);
    expect(floor.isAboveFloor(-26, 640, -6)).toBe(false);
    expect(floor.isAboveFloor(-20, 640, -6)).toBe(true);
  });
});
