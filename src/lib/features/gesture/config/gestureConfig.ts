import { DEFAULT_ACTIVE_REGION } from '../utils/activeRegion';

/**
 * Nova Gesture System Configuration
 *
 * Central configuration for:
 * - Hand gesture detection
 * - Pinch interaction
 * - Dwell click
 * - Drag interaction
 * - Cursor smoothing
 * - Target assistance
 * - Gesture cooldowns
 *
 * IMPORTANT:
 * This file contains thresholds/configuration only.
 * Gesture detection belongs to gestureEngine.ts.
 * Interaction transitions belong to gestureStateMachine.ts.
 */

const pinchConfig = {
  startThreshold: 0.32,
  releaseThreshold: 0.42,
  releaseLatchThreshold: 0.42,
  releaseDebounceMs: 50,
  // Unused: index drag timing is controlled by GESTURE_CONFIG.drag.startDelayMs.
  dragHoldDurationMs: 350,
  // Unused: middle-click now uses click.minHoldMs.
  clickMaxDurationMs: 350,

  /**
   * Landmark indices used for pinch detection.
   *
   * MediaPipe Hand Landmarks:
   * 4  = THUMB_TIP
   * 8  = INDEX_FINGER_TIP
   * 12 = MIDDLE_FINGER_TIP
   * 16 = RING_FINGER_TIP
   */
  pinchLandmarks: {
    index: { thumb: 4, finger: 8 }, // thumb → index tip
    middle: { thumb: 4, finger: 12 }, // thumb → middle tip
    ring: { thumb: 4, finger: 16 }, // thumb → ring tip
  } as const,
} as const;

if (!(pinchConfig.releaseLatchThreshold > pinchConfig.startThreshold)) {
  throw new RangeError(
    'GESTURE_CONFIG.pinch.releaseLatchThreshold must be greater than startThreshold',
  );
}

export const GESTURE_CONFIG = {
  hand: {
    minDetectionConfidence: 0.5,
    landmarkCount: 21,
    maxHands: 2,
  },

  pinch: pinchConfig,

  /**
   * Middle-pinch click acceptance settings.
   * Defaults: enabled, 100 ms hold, 500 ms global cooldown,
   * 12 px maximum cursor variation across 100 ms, and 600 px/s maximum speed.
   * TODO: persist these Settings preferences across app restarts.
   */
  click: {
    enabled: true,
    minHoldMs: 100,
    cooldownMs: 150,
    stabilityRadiusPx: 12,
    stabilityWindowMs: 100,
    maxClickSpeedPxPerSec: 600,
  } satisfies GestureClickConfig,

  dwell: {
    // Unused: dwell-click is intentionally disabled.
    durationMs: 1200,
    maxMovementPx: 26,
    // Unused while dwell-click is disabled.
    cooldownMs: 800,
  },

  cursor: {
    minX: 0,
    minY: 0,
    smoothing: {
      // Filter inputs are normalized camera coordinates (0..1), not pixels.
      minCutoff: 0.5,
      beta: 5,
      derivativeCutoff: 1.0,
    },
    deadzonePx: 8,
    edgeGuardPct: 0.03, // kept for back-compat; hysteresis uses enter/leave below
    /** Placeholder – tune by hand. Guard activates when any anchor landmark ≤ this fraction from frame edge. */
    edgeGuardEnterPct: 0.03,
    /** Placeholder – tune by hand. Guard deactivates only when ALL anchor landmarks > this fraction from frame edge. */
    edgeGuardLeavePct: 0.07,
    /** Placeholder – tune by hand. ms the EDGE guard must be continuously active before showing "Move hand back" hint. */
    edgeGuardHintDelayMs: 500,
    /** Placeholder – tune by hand. Minimum hand size (wrist→middleMCP normalised) to show the hint (filters out no-hand noise). */
    edgeGuardHintHandSizeThreshold: 0.08,
    reacquisitionDecayMs: 150,
    reacquisitionMaxDurationMs: 500,
    reacquisitionClickOffsetPx: 12,
    mouseTakeoverDistancePx: 6,
    mouseTakeoverWindowMs: 250,
  },

  activeRegion: DEFAULT_ACTIVE_REGION,

  targetAssist: {
    radiusPx: 140,
    strength: 0.6,
    targetExpansionPx: 12,
    maxPullPx: 24,
  },

  drag: {
    startDelayMs: 350,
    handLossGraceMs: 400,
    velocityLookaheadEnabled: false,
    velocityLookaheadMaxPx: 24,
    // Unused: index drag currently begins based on hold duration only.
    movementThresholdPx: 4,
    // Unused: release is handled by the pinch release debounce.
    releaseCooldownMs: 150,
  },

  interaction: {
    // Unused: click cooldown is configured by GESTURE_CONFIG.click.cooldownMs.
    transitionCooldownMs: 50,
  },

  debug: {
    hudEnabled: false,
  },

  /**
   * Magnetic cursor – snaps the display cursor to the nearest .gesture-hoverable
   * element when the raw cursor touches (enters) the button rect.
   * All values are placeholders – tune by hand.
   */
  magnet: {
    /** Placeholder – tune by hand. Enable/disable the magnet feature. */
    enabled: true,
    /** Capture distance for regular hoverable targets; resize handles use their wider radius below. */
    captureRadiusPx: 2,
    /** Larger capture fringe for resize handles. */
    resizeCaptureRadiusPx: 10,
    /** Placeholder – tune by hand. Distance (px) from raw cursor to nearest button EDGE before the lock releases (small sticky zone just outside the button). */
    releaseRadiusPx: 24,
  },

  doubleGesture: {
    maxIntervalMs: 450,
    releaseGapMs: 100,
  },

  openHand: {
    minExtendedFingers: 4,
    fingerCount: 5,
    extensionThreshold: 0.15,
  },

  fist: {
    maxExtendedFingers: 0,
    tolerance: 0.08,
    releaseConfirmMs: 120,
  },

  scroll: {
    /** Hold time (ms) before 1-finger / 2-finger scroll begins. */
    confirmMs: 100,
    /** Continuous vertical scroll speed in CSS pixels per second. */
    speedPxPerSec: 480,
    /** Cap per-frame delta (px) to prevent jumps after frame stalls. */
    maxFrameDeltaPx: 48,
    /** Minimum interval (ms) between scroll steps forwarded to the child web tab. */
    webTabIntervalMs: 220,
  },
} as const;

export interface GestureClickConfig {
  enabled: boolean;
  minHoldMs: number;
  cooldownMs: number;
  stabilityRadiusPx: number;
  stabilityWindowMs: number;
  maxClickSpeedPxPerSec: number;
}

export type GestureConfig = typeof GESTURE_CONFIG;

export type GestureInteractionState =
  | 'IDLE'
  | 'HOVER'
  | 'DWELL_PENDING'
  | 'DWELL_TRIGGER'
  | 'PINCH_START'
  | 'PINCH_HOLD'
  | 'DRAGGING'
  | 'RELEASE'
  | 'COOLDOWN';

export type GestureAction =
  | 'CURSOR_MOVE'
  | 'DWELL_START'
  | 'DWELL_TRIGGER'
  | 'CLICK'
  | 'PINCH_START'
  | 'DRAG_START'
  | 'DRAG_MOVE'
  | 'DRAG_END'
  | 'PINCH_END'
  | 'DOUBLE_PINCH'
  | 'DOUBLE_FIST'
  | 'SCROLL_UP'
  | 'SCROLL_DOWN';

export function getGestureConfig(): GestureConfig {
  return GESTURE_CONFIG;
}
