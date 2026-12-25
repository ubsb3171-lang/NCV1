import { describe, expect, it } from 'vitest';
import type { NormalizedLandmark } from '@mediapipe/tasks-vision';
import { GESTURE_CONFIG } from '../../config/gestureConfig';
import { areIndexFingerTipsTouching, detectPrimaryHandGestures } from '../gestureEngine';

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

function createIndexPointingHand(): NormalizedLandmark[] {
  const landmarks = createHand(0.5, 0.6);
  const wrist = landmarks[0];
  for (const index of [5, 9, 13, 17]) {
    landmarks[index] = { ...wrist, y: wrist.y + 0.1 };
  }
  for (const index of [8]) {
    landmarks[index] = { ...wrist, y: wrist.y - 0.2 };
  }
  for (const index of [12, 16, 20]) {
    landmarks[index] = { ...wrist, y: wrist.y + 0.02 };
  }
  landmarks[2] = { ...wrist, y: wrist.y + 0.1 };
  landmarks[4] = { ...wrist, y: wrist.y + 0.05 };
  return landmarks;
}

function createTwoFingerScrollHand(): NormalizedLandmark[] {
  const landmarks = createIndexPointingHand();
  const wrist = landmarks[0];
  landmarks[12] = { ...wrist, y: wrist.y - 0.2 };
  return landmarks;
}

function createClosedFist(): NormalizedLandmark[] {
  const landmarks: NormalizedLandmark[] = Array.from(
    { length: GESTURE_CONFIG.hand.landmarkCount },
    () => ({ x: 0.4, y: 0.5, z: 0, visibility: 1 }),
  );
  landmarks[0] = { x: 0.4, y: 0.5, z: 0, visibility: 1 };
  for (const index of [2, 5, 9, 13, 17]) {
    landmarks[index] = { x: 0.4, y: 0.4, z: 0, visibility: 1 };
  }
  for (const index of [4, 8, 12, 16, 20]) {
    landmarks[index] = { x: 0.4, y: 0.45, z: 0, visibility: 1 };
  }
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

    expect(result.handPosition.x).toBeCloseTo(0.2);
    expect(result.handPosition.y).toBeCloseTo(0.6);
  });

  it('detects an extended index finger as scroll up', () => {
    const result = detectPrimaryHandGestures([createIndexPointingHand()]);

    expect(result.isIndexFingerExtended).toBe(true);
    expect(result.scrollGesture).toBe('up');
    expect(result.isOpenHand).toBe(false);
    expect(result.isFist).toBe(false);
  });

  it('detects raised index and middle fingers as scroll down', () => {
    const result = detectPrimaryHandGestures([createTwoFingerScrollHand()]);

    expect(result.isIndexFingerExtended).toBe(true);
    expect(result.scrollGesture).toBe('down');
    expect(result.isOpenHand).toBe(false);
    expect(result.isFist).toBe(false);
  });

  it('does not classify open hand, fist, or pinches as scroll gestures', () => {
    const openHand = createTwoFingerScrollHand();
    const wrist = openHand[0];
    openHand[16] = { ...wrist, y: wrist.y - 0.2 };
    openHand[20] = { ...wrist, y: wrist.y - 0.2 };

    const middlePinch = createHand(
      GESTURE_CONFIG.pinch.releaseThreshold + 0.1,
      GESTURE_CONFIG.pinch.startThreshold * 0.9,
    );

    expect(detectPrimaryHandGestures([openHand]).scrollGesture).toBeNull();
    expect(detectPrimaryHandGestures([createClosedFist()]).scrollGesture).toBeNull();
    expect(detectPrimaryHandGestures([middlePinch]).scrollGesture).toBeNull();
  });

  it('does not require the thumb to be folded for a fist', () => {
    const closedFist = createClosedFist();
    const thumbUp = createClosedFist();
    thumbUp[4] = { x: 0.4, y: 0.1, z: 0, visibility: 1 };

    expect(detectPrimaryHandGestures([closedFist]).isFist).toBe(true);
    expect(detectPrimaryHandGestures([thumbUp]).isFist).toBe(true);
  });

  it('detects index fingertips touching within the gesture tolerance', () => {
    const first = createIndexPointingHand();
    const second = createIndexPointingHand();
    second[8] = { ...first[8], x: first[8].x + 0.04 };
    expect(areIndexFingerTipsTouching(first, second)).toBe(true);

    second[8] = { ...first[8], x: first[8].x + 0.06 };
    expect(areIndexFingerTipsTouching(first, second)).toBe(false);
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
