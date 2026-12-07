import { describe, expect, it } from 'vitest';
import type { NormalizedLandmark } from '@mediapipe/tasks-vision';
import { GESTURE_CONFIG } from '../../config/gestureConfig';
import { detectPrimaryHandGestures } from '../gestureEngine';

function createHand(
  indexDistance: number,
  middleDistance: number,
  handScale = 1,
  ringDistance = GESTURE_CONFIG.pinch.releaseThreshold + 0.1,
): NormalizedLandmark[] {
  const landmarks: NormalizedLandmark[] = Array.from(
    { length: GESTURE_CONFIG.hand.landmarkCount },
    () => ({
      x: 0.2,
      y: 0.1,
      z: 0,
      visibility: 1,
    }),
  );
  landmarks[0] = { x: 0.2, y: 0.1, z: 0, visibility: 1 };
  landmarks[9] = { x: 0.2, y: 0.1 + handScale, z: 0, visibility: 1 };
  landmarks[4] = { x: 0.2, y: 0.1, z: 0, visibility: 1 };
  landmarks[8] = { x: 0.2 + indexDistance * handScale, y: 0.1, z: 0, visibility: 1 };
  landmarks[12] = { x: 0.2 + middleDistance * handScale, y: 0.1, z: 0, visibility: 1 };
  landmarks[16] = { x: 0.2 + ringDistance * handScale, y: 0.1, z: 0, visibility: 1 };
  return landmarks;
}

describe('detectPrimaryHandGestures characterization', () => {
  it('normalizes pinch distance by wrist-to-landmark-9 hand scale', () => {
    const result = detectPrimaryHandGestures([
      createHand(
        GESTURE_CONFIG.pinch.startThreshold * 0.9,
        GESTURE_CONFIG.pinch.releaseThreshold + 0.1,
        2,
      ),
    ]);

    expect(result.handDetected).toBe(true);
    expect(result.isPinching).toBe(true);
    expect(result.pinchingFinger).toBe('index');
  });

  it('uses the midpoint of landmarks 0 and 9 for cursor position', () => {
    const result = detectPrimaryHandGestures([
      createHand(
        GESTURE_CONFIG.pinch.releaseThreshold + 0.1,
        GESTURE_CONFIG.pinch.releaseThreshold + 0.2,
      ),
    ]);

    expect(result.handPosition.x).toBeCloseTo(0.8);
    expect(result.handPosition.y).toBeCloseTo(0.6);
  });

  it('does not start an index pinch at exactly the start threshold', () => {
    const result = detectPrimaryHandGestures([
      createHand(GESTURE_CONFIG.pinch.startThreshold, GESTURE_CONFIG.pinch.releaseThreshold + 0.1),
    ]);

    expect(result.isPinching).toBe(false);
    expect(result.pinchingFinger).toBeNull();
  });

  it('does not classify a middle pinch when the index distance is exactly the release threshold', () => {
    const result = detectPrimaryHandGestures([
      createHand(GESTURE_CONFIG.pinch.releaseThreshold, GESTURE_CONFIG.pinch.startThreshold * 0.9),
    ]);

    expect(result.isPinching).toBe(false);
    expect(result.pinchingFinger).toBeNull();
  });

  it('classifies middle pinch only when the index is beyond the release threshold', () => {
    const result = detectPrimaryHandGestures([
      createHand(
        GESTURE_CONFIG.pinch.releaseThreshold + 0.01,
        GESTURE_CONFIG.pinch.startThreshold * 0.9,
      ),
    ]);

    expect(result.isPinching).toBe(true);
    expect(result.pinchingFinger).toBe('middle');
  });

  it('classifies a ring pinch only when index and middle fingers are released', () => {
    const result = detectPrimaryHandGestures([
      createHand(
        GESTURE_CONFIG.pinch.releaseThreshold + 0.1,
        GESTURE_CONFIG.pinch.releaseThreshold + 0.1,
        1,
        GESTURE_CONFIG.pinch.startThreshold * 0.9,
      ),
    ]);

    expect(result.isPinching).toBe(true);
    expect(result.pinchingFinger).toBe('ring');
  });
});
