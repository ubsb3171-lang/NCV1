import { describe, expect, it } from 'vitest';
import { GESTURE_CONFIG } from '../../config/gestureConfig';
import { PinchState } from '../pinchState';

const config = GESTURE_CONFIG.pinch;
const releasedIndexDistance = config.releaseLatchThreshold + 0.01;

describe('PinchState', () => {
  it('uses the distinct default latch and debounce settings', () => {
    expect(config.releaseLatchThreshold).toBe(0.42);
    expect(config.releaseDebounceMs).toBe(50);
  });

  it('starts an index pinch only below startThreshold', () => {
    const pinch = new PinchState();

    expect(pinch.update(config.startThreshold - 0.01, 1, 0)).toBe('index');
    expect(new PinchState().update(config.startThreshold, 1, 0)).toBeNull();
  });

  it('stays active through distances above startThreshold up to the release latch', () => {
    const pinch = new PinchState();
    pinch.update(config.startThreshold - 0.01, 1, 0);

    expect(pinch.update(0.33, 1, 10)).toBe('index');
    expect(pinch.update(config.releaseLatchThreshold, 1, 20)).toBe('index');
  });

  it('releases only after the distance stays above the latch for the full debounce', () => {
    const pinch = new PinchState();
    pinch.update(config.startThreshold - 0.01, 1, 100);

    expect(pinch.update(releasedIndexDistance, 1, 200)).toBe('index');
    expect(pinch.update(releasedIndexDistance, 1, 200 + config.releaseDebounceMs - 1)).toBe(
      'index',
    );
    expect(pinch.update(releasedIndexDistance, 1, 200 + config.releaseDebounceMs)).toBeNull();
  });

  it('cancels a brief release spike when the distance returns below the latch', () => {
    const pinch = new PinchState();
    pinch.update(config.startThreshold - 0.01, 1, 0);

    expect(pinch.update(releasedIndexDistance, 1, 100)).toBe('index');
    expect(pinch.update(releasedIndexDistance, 1, 100 + config.releaseDebounceMs - 1)).toBe(
      'index',
    );
    expect(pinch.update(config.releaseLatchThreshold, 1, 149)).toBe('index');
    expect(pinch.update(releasedIndexDistance, 1, 150)).toBe('index');
    expect(pinch.update(releasedIndexDistance, 1, 150 + config.releaseDebounceMs - 1)).toBe(
      'index',
    );
    expect(pinch.update(releasedIndexDistance, 1, 150 + config.releaseDebounceMs)).toBeNull();
  });

  it('keeps alternating start-threshold flicker as one pinch', () => {
    const pinch = new PinchState();
    const samples = [0.31, 0.33, 0.31, 0.33, 0.31, 0.33];
    let starts = 0;
    let wasActive = false;

    samples.forEach((distance, index) => {
      const current = pinch.update(distance, 1, index * 10);
      if (!wasActive && current !== null) starts += 1;
      expect(current).toBe('index');
      wasActive = current !== null;
    });

    expect(starts).toBe(1);
  });

  it('uses the old releaseThreshold for middle classification and the new latch for release', () => {
    const pinch = new PinchState();

    expect(pinch.update(config.releaseThreshold, config.startThreshold - 0.01, 0)).toBeNull();
    expect(pinch.update(config.releaseThreshold + 0.01, config.startThreshold - 0.01, 1)).toBe(
      'middle',
    );
    expect(pinch.update(config.releaseThreshold + 0.01, config.releaseLatchThreshold, 2)).toBe(
      'middle',
    );
    expect(
      pinch.update(config.releaseThreshold + 0.01, config.releaseLatchThreshold + 0.01, 3),
    ).toBe('middle');
    expect(
      pinch.update(
        config.releaseThreshold + 0.01,
        config.releaseLatchThreshold + 0.01,
        3 + config.releaseDebounceMs,
      ),
    ).toBeNull();
  });

  it('clears active pinch state on reset and allows a new pinch to start', () => {
    const pinch = new PinchState();
    pinch.update(config.startThreshold - 0.01, 1, 0);
    pinch.update(releasedIndexDistance, 1, 10);
    pinch.reset();

    expect(pinch.update(config.startThreshold - 0.01, 1, 11)).toBe('index');
  });

  it.each([config.startThreshold, config.startThreshold - 0.01, Number.NaN])(
    'rejects a release latch threshold (%s) that is not greater than start',
    (releaseLatchThreshold) => {
      expect(
        () =>
          new PinchState({
            startThreshold: config.startThreshold,
            releaseThreshold: config.releaseThreshold,
            releaseLatchThreshold,
            releaseDebounceMs: config.releaseDebounceMs,
          }),
      ).toThrow(/releaseLatchThreshold must be greater than startThreshold/);
    },
  );
});
