import { describe, expect, it } from 'vitest';
import type { NormalizedLandmark } from '@mediapipe/tasks-vision';
import { identifyHands, physicalHandSide } from '../handSelection';

const hand = (x: number) => [{ x, y: 0.5, z: 0 }] as NormalizedLandmark[];

describe('physical hand selection', () => {
  it('maps handedness according to whether the input frame is mirrored', () => {
    expect(physicalHandSide('Left', false)).toBe('right');
    expect(physicalHandSide('Right', false)).toBe('left');
    expect(physicalHandSide('Left', true)).toBe('left');
    expect(physicalHandSide('unknown', false)).toBeNull();
  });

  it('pairs each detected hand with its physical side', () => {
    const right = hand(0.2);
    const left = hand(0.8);

    expect(
      identifyHands([left, right], [[{ categoryName: 'Right' }], [{ categoryName: 'Left' }]]),
    ).toEqual({ left, right });
  });

  it('uses direct handedness labels for mirrored frames', () => {
    const left = hand(0.8);
    const right = hand(0.2);

    expect(
      identifyHands([left, right], [[{ categoryName: 'Left' }], [{ categoryName: 'Right' }]], true),
    ).toEqual({ left, right });
  });

  it('assigns a usable primary side when handedness is missing', () => {
    const first = hand(0.2);
    const second = hand(0.8);

    expect(identifyHands([first, second])).toEqual({ right: first, left: second });
  });
});
