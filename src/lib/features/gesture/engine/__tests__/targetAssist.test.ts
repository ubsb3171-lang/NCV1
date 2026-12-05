import { afterEach, describe, expect, it, vi } from 'vitest';
import { GESTURE_CONFIG } from '../../config/gestureConfig';
import { applyTargetAssist } from '../targetAssist';

const config = GESTURE_CONFIG.targetAssist;
let targets: HTMLElement[] = [];

function target(left: number, top: number, right: number, bottom: number): HTMLElement {
  const element = document.createElement('button');
  element.className = 'gesture-hoverable';
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({
    left,
    top,
    right,
    bottom,
    width: right - left,
    height: bottom - top,
    x: left,
    y: top,
    toJSON: () => ({}),
  } as DOMRect);
  targets.push(element);
  document.body.append(element);
  return element;
}

afterEach(() => {
  targets.forEach((element) => element.remove());
  targets = [];
  vi.restoreAllMocks();
});

describe('applyTargetAssist characterization', () => {
  it('does not pull at exactly the configured radius', () => {
    target(config.radiusPx, 0, config.radiusPx + 20, 20);

    expect(applyTargetAssist(0, 0, config)).toEqual({ x: 0, y: 0, isAssisted: false });
  });

  it('pulls toward the nearest point on a target rectangle using the configured formula', () => {
    target(70, 0, 100, 30);
    const result = applyTargetAssist(0, 0, config);
    const distance = 70;
    const expectedPull = Math.min(
      distance * (1 - distance / config.radiusPx) * config.strength,
      config.maxPullPx,
    );

    expect(result).toEqual({ x: Math.round(expectedPull), y: 0, isAssisted: true });
  });

  it('uses the nearest target when more than one target is in range', () => {
    target(70, 0, 90, 20);
    target(10, 0, 20, 10);

    const result = applyTargetAssist(0, 0, config);
    const nearestDistance = 10;
    const expectedPull =
      nearestDistance * (1 - nearestDistance / config.radiusPx) * config.strength;

    expect(result.x).toBe(Math.round(expectedPull));
    expect(result.y).toBe(0);
    expect(result.isAssisted).toBe(true);
  });

  it("keeps the configured maximum pull above the formula's maximum possible pull", () => {
    target(70, 0, 100, 30);
    const expectedUncapped = 70 * (1 - 70 / config.radiusPx) * config.strength;
    const maximumFormulaPull = (config.radiusPx * config.strength) / 4;

    // QUIRK: with the current radius and strength, the formula tops out below maxPullPx, so its cap is never active.
    expect(maximumFormulaPull).toBeLessThan(config.maxPullPx);
    expect(applyTargetAssist(0, 0, config).x).toBe(Math.round(expectedUncapped));
  });

  it('returns the rounded input unchanged when there are no targets', () => {
    expect(applyTargetAssist(12.4, 8.6, config)).toEqual({
      x: 12,
      y: 9,
      isAssisted: false,
    });
  });
});
