// gestureEngine.ts
// Phase 3 Gesture Architecture
// Raw MediaPipe landmarks → semantic gesture detection.

import type { NormalizedLandmark } from '@mediapipe/tasks-vision';
import { GESTURE_CONFIG } from '../config/gestureConfig';

const INDEX_TIP_TOUCH_DISTANCE = 0.05;

export type ScrollGestureDirection = 'up' | 'down';

/**
 * Semantic result produced by the gesture engine.
 *
 * This layer knows nothing about:
 * - DOM
 * - Svelte
 * - stores
 * - cursor rendering
 * - mouse events
 *
 * It only describes what the hand is doing.
 */
export interface GestureDetectionResult {
  handDetected: boolean;
  isOpenHand: boolean;
  isPinching: boolean;
  pinchingFinger: 'index' | 'middle' | 'ring' | null;
  pinchDistances: { index: number; middle: number; ring?: number } | null;
  isFist: boolean;
  isIndexFingerExtended: boolean;
  scrollGesture: ScrollGestureDirection | null;

  /**
   * Normalized palm position.
   * x: 0..1
   * y: 0..1
   */
  handPosition: {
    x: number;
    y: number;
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function landmarkDistance(a: NormalizedLandmark, b: NormalizedLandmark): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;

  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/**
 * Hand scale used to normalize pinch distance.
 *
 * Wrist (0) → middle MCP (9)
 */
function handScale(landmarks: NormalizedLandmark[]): number {
  if (landmarks.length < 10) {
    return 0;
  }

  return landmarkDistance(landmarks[0], landmarks[9]);
}

function isFingerExtended(
  landmarks: NormalizedLandmark[],
  mcpIndex: number,
  tipIndex: number,
  threshold: number,
): boolean {
  if (landmarks.length <= tipIndex || landmarks.length <= mcpIndex) {
    return false;
  }

  const wrist = landmarks[0];
  const mcp = landmarks[mcpIndex];
  const tip = landmarks[tipIndex];

  const mcpDistance = landmarkDistance(mcp, wrist);
  const tipDistance = landmarkDistance(tip, wrist);

  return tipDistance > mcpDistance * (1 + threshold);
}

// ---------------------------------------------------------------------------
// Main detection
// ---------------------------------------------------------------------------

export function detectPrimaryHandGestures(
  landmarksArray: NormalizedLandmark[][] | null | undefined,
): GestureDetectionResult {
  const defaultResult: GestureDetectionResult = {
    handDetected: false,
    isOpenHand: false,
    isPinching: false,
    pinchingFinger: null,
    pinchDistances: null,
    isFist: false,
    isIndexFingerExtended: false,
    scrollGesture: null,
    handPosition: {
      x: 0,
      y: 0,
    },
  };

  if (!landmarksArray || landmarksArray.length === 0) {
    return defaultResult;
  }

  /** Classifies one candidate hand; the gesture store evaluates each tracked hand separately. */
  const primary = landmarksArray[0];

  if (!primary || primary.length < GESTURE_CONFIG.hand.landmarkCount) {
    return defaultResult;
  }

  const scale = handScale(primary);

  if (scale <= 0.005) {
    return defaultResult;
  }

  // -----------------------------------------------------------------------
  // Finger extension
  // -----------------------------------------------------------------------

  const fingers = [
    {
      mcp: 5,
      tip: 8,
    },
    {
      mcp: 9,
      tip: 12,
    },
    {
      mcp: 13,
      tip: 16,
    },
    {
      mcp: 17,
      tip: 20,
    },
  ];

  const extendedFingers = fingers.map((finger) =>
    isFingerExtended(primary, finger.mcp, finger.tip, GESTURE_CONFIG.openHand.extensionThreshold),
  );
  const extendedCount = extendedFingers.filter(Boolean).length;

  const isOpenHand = extendedCount >= GESTURE_CONFIG.openHand.minExtendedFingers;

  const isFist = extendedCount <= GESTURE_CONFIG.fist.maxExtendedFingers;

  // -----------------------------------------------------------------------
  // Pinch
  // -----------------------------------------------------------------------

  const thumbTip = primary[GESTURE_CONFIG.pinch.pinchLandmarks.index.thumb];

  const indexTip = primary[GESTURE_CONFIG.pinch.pinchLandmarks.index.finger];

  const middleTip = primary[GESTURE_CONFIG.pinch.pinchLandmarks.middle.finger];
  const ringTip = primary[GESTURE_CONFIG.pinch.pinchLandmarks.ring.finger];

  if (!thumbTip || !indexTip || !middleTip || !ringTip) {
    return defaultResult;
  }

  const indexDistance = landmarkDistance(thumbTip, indexTip) / scale;

  const middleDistance = landmarkDistance(thumbTip, middleTip) / scale;
  const ringDistance = landmarkDistance(thumbTip, ringTip) / scale;

  let isPinching = false;
  let pinchingFinger: 'index' | 'middle' | 'ring' | null = null;

  const [indexExtended, middleExtended, ringExtended, pinkyExtended] = extendedFingers;
  const twoFingerScrollPose = indexExtended && middleExtended && !ringExtended && !pinkyExtended;

  /**
   * Middle pinch has priority because it is the click gesture.
   *
   * Requiring the index finger to be outside the release threshold
   * prevents both pinch classifications from firing at once.
   */
  if (
    middleDistance < GESTURE_CONFIG.pinch.startThreshold &&
    indexDistance > GESTURE_CONFIG.pinch.releaseThreshold &&
    ringDistance > GESTURE_CONFIG.pinch.releaseThreshold
  ) {
    isPinching = true;
    pinchingFinger = 'middle';
  } else if (
    ringDistance < GESTURE_CONFIG.pinch.startThreshold &&
    indexDistance > GESTURE_CONFIG.pinch.releaseThreshold &&
    middleDistance > GESTURE_CONFIG.pinch.releaseThreshold &&
    !twoFingerScrollPose
  ) {
    isPinching = true;
    pinchingFinger = 'ring';
  } else if (
    indexDistance < GESTURE_CONFIG.pinch.startThreshold &&
    middleDistance > GESTURE_CONFIG.pinch.releaseThreshold &&
    ringDistance > GESTURE_CONFIG.pinch.releaseThreshold
  ) {
    isPinching = true;
    pinchingFinger = 'index';
  }

  // -----------------------------------------------------------------------
  // Palm position
  // -----------------------------------------------------------------------

  const wrist = primary[0];
  const middleMcp = primary[9];

  const palmX = (wrist.x + middleMcp.x) / 2;
  const palmY = (wrist.y + middleMcp.y) / 2;

  const handPosition = {
    x: Math.max(0, Math.min(1, palmX)),
    y: Math.max(0, Math.min(1, palmY)),
  };

  let scrollGesture: ScrollGestureDirection | null = null;
  if (!isPinching && !isFist && !isOpenHand && indexExtended && !ringExtended && !pinkyExtended) {
    scrollGesture = middleExtended ? 'down' : 'up';
  }

  return {
    handDetected: true,
    isOpenHand,
    isPinching,
    pinchingFinger,
    pinchDistances: { index: indexDistance, middle: middleDistance, ring: ringDistance },
    isFist,
    isIndexFingerExtended: indexExtended,
    scrollGesture,
    handPosition,
  };
}

export function areIndexFingerTipsTouching(
  firstHand: NormalizedLandmark[],
  secondHand: NormalizedLandmark[],
): boolean {
  const firstTip = firstHand[8];
  const secondTip = secondHand[8];
  if (!firstTip || !secondTip) return false;
  return Math.hypot(firstTip.x - secondTip.x, firstTip.y - secondTip.y) <= INDEX_TIP_TOUCH_DISTANCE;
}
