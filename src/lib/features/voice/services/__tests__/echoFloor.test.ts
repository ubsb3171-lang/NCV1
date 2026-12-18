import { describe, expect, it } from 'vitest';
import { EchoFloor } from '../echoFloor';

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
});
