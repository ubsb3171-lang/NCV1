import { describe, expect, it, vi } from 'vitest';
import { TtsDuckingController } from '../ttsDucking';

describe('TtsDuckingController', () => {
  it('uses a moderate default duck level', () => {
    const setVolume = vi.fn();
    const ducking = new TtsDuckingController();
    ducking.duck(1, setVolume);
    expect(setVolume).toHaveBeenCalledWith(0.65, 120);
  });

  it('ducks once and restores the previous gain', () => {
    const setVolume = vi.fn();
    const setGain = vi.fn();
    const ducking = new TtsDuckingController({ duckGain: 0.25, rampMs: 120 });
    ducking.duck(1.15, setVolume);
    ducking.duck(1.15, setVolume);
    expect(setVolume).toHaveBeenCalledTimes(1);
    expect(setVolume).toHaveBeenCalledWith(0.25, 120);
    expect(ducking.restore(setGain)).toBe(true);
    expect(setGain).toHaveBeenCalledWith(1.15, 120);
  });

  it('defers restoration when a newer utterance is still pending', () => {
    const setGain = vi.fn();
    const ducking = new TtsDuckingController({ duckGain: 0.25, rampMs: 120 });
    ducking.duck(1.15, vi.fn());
    expect(ducking.restore(setGain, false)).toBe(false);
    expect(ducking.isActive()).toBe(true);
    expect(setGain).not.toHaveBeenCalled();

    expect(ducking.restore(setGain, true)).toBe(true);
    expect(ducking.isActive()).toBe(false);
    expect(setGain).toHaveBeenCalledWith(1.15, 120);
  });

  it('cancel prevents an old restore', () => {
    const setGain = vi.fn();
    const ducking = new TtsDuckingController();
    ducking.duck(1.15, vi.fn());
    ducking.cancel();
    expect(ducking.restore(setGain)).toBe(false);
    expect(setGain).not.toHaveBeenCalled();
  });
});
