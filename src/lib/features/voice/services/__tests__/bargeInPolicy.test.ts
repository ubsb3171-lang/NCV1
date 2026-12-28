import { describe, expect, it } from 'vitest';
import { BargeInPolicy, effectiveBargeInMode } from '../bargeInPolicy';
import type { VadFrameInfo } from '../sileroVad';

const speaking = (voicedMs: number, quietMs = 0): VadFrameInfo => ({
  state: 'speaking',
  voicedMs,
  quietMs,
  prob: 0.9,
  rawProb: 0.9,
  rmsDb: -20,
  windowDb: -20,
  gateOpen: true,
});
const idle: VadFrameInfo = {
  state: 'idle',
  voicedMs: 0,
  quietMs: 0,
  prob: 0.01,
  rawProb: 0.01,
  rmsDb: -60,
  windowDb: -60,
  gateOpen: true,
};

describe('BargeInPolicy', () => {
  it('does nothing while idle', () => {
    expect(new BargeInPolicy().step(idle, true)).toBe('none');
  });

  it('ducks when speech starts, then interrupts once speech is confirmed', () => {
    const p = new BargeInPolicy({ confirmMs: 400 });
    expect(p.step(speaking(96), true)).toBe('duck');
    expect(p.step(speaking(200), true)).toBe('none');
    expect(p.step(speaking(416), true)).toBe('interrupt');
    // after the interrupt it is ready for a new candidate
    expect(p.step(idle, true)).toBe('none');
  });

  it('unducks when the candidate speech stops before confirmation', () => {
    const p = new BargeInPolicy();
    expect(p.step(speaking(96), true)).toBe('duck');
    expect(p.step(idle, true)).toBe('unduck');
    expect(p.step(idle, true)).toBe('none');
  });

  it('unducks after a long quiet gap inside unconfirmed speech', () => {
    const p = new BargeInPolicy({ releaseQuietMs: 320 });
    expect(p.step(speaking(96), true)).toBe('duck');
    expect(p.step(speaking(128, 320), true)).toBe('unduck');
  });

  it('restores the volume if Nova stops speaking while ducked', () => {
    const p = new BargeInPolicy();
    expect(p.step(speaking(96), true)).toBe('duck');
    expect(p.step(speaking(160), false)).toBe('unduck');
  });

  it('never acts when barge-in is not active', () => {
    const p = new BargeInPolicy();
    expect(p.step(speaking(800), false)).toBe('none');
  });
});

describe('effectiveBargeInMode', () => {
  it('returns the explicit barge-in setting for every STT mode', () => {
    expect(effectiveBargeInMode('smart', 'live')).toBe('smart');
    expect(effectiveBargeInMode('smart', 'cloud')).toBe('smart');
    expect(effectiveBargeInMode('smart', 'local')).toBe('smart');
    expect(effectiveBargeInMode('classic', 'live')).toBe('classic');
  });
});
